const { CognitoUserPool, CognitoUser, AuthenticationDetails } = require('amazon-cognito-identity-js');
const readline = require('readline');

// AWS Cognito ユーザープールの設定
const poolData = {
    UserPoolId: 'ap-northeast-1_bY2byhlCa',
    ClientId: '6ialca0p8u0lsgvbmvsljfm305'
};
const userPool = new CognitoUserPool(poolData);

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const askQuestion = (query) => new Promise((resolve) => rl.question(query, resolve));

async function main() {
    console.log("========================================");
    console.log("  Sesame リフレッシュトークン取得ツール (Node.js版)");
    console.log("========================================");
    
    const email = await askQuestion("Sesame アカウントのメールアドレス: ");
    if (!email) {
        console.error("エラー: メールアドレスを入力してください");
        rl.close();
        return;
    }

    const userData = {
        Username: email,
        Pool: userPool
    };
    const cognitoUser = new CognitoUser(userData);
    
    cognitoUser.setAuthenticationFlowType('CUSTOM_AUTH');

    const authenticationDetails = new AuthenticationDetails({
        Username: email
    });

    console.log("\n>>> Cognito にサインインリクエスト送信中...");

    cognitoUser.initiateAuth(authenticationDetails, {
        onSuccess: async function(result) {
            console.log("\n✅ 認証成功！");
            
            // SDK 内部で ConfirmDevice (SRPデバイス登録) が自動的に実行されるため、
            // その完了を待つために5秒スリープします。
            console.log(">>> デバイス登録（ConfirmDevice）の完了を待っています...");
            await new Promise(resolve => setTimeout(resolve, 5000));

            const refreshToken = result.getRefreshToken().getToken();
            
            // メモリ内ストレージからデバイスキーとシークレットを取得
            const storage = userPool.storage;
            let deviceKey = cognitoUser.deviceKey;
            
            if (!deviceKey) {
                const keyPrefix = `cognito-idp.${poolData.ClientId}.${cognitoUser.getUsername()}`;
                deviceKey = storage[`${keyPrefix}.deviceKey`];
            }

            console.log("\n========== 取得結果 (コピーしてご利用ください) ==========");
            console.log(`REFRESH_TOKEN:`);
            console.log(refreshToken);
            console.log(`\nDEVICE_KEY:`);
            console.log(deviceKey || "(取得できませんでした。ログイン完了時のデバイスキーを確認してください)");
            console.log("======================================================");
            
            // ファイル保存と環境変数の更新
            if (deviceKey) {
                const fs = require('fs');
                const { execSync } = require('child_process');

                // 1. ファイルに保存 (バックアップ用)
                fs.writeFileSync('refresh_token.txt', refreshToken);
                fs.writeFileSync('device_key.txt', deviceKey);
                console.log("\n→ refresh_token.txt と device_key.txt に保存しました。");

                // 2. ローカル開発用 .dev.vars の自動更新
                let devVarsContent = '';
                if (fs.existsSync('.dev.vars')) {
                    devVarsContent = fs.readFileSync('.dev.vars', 'utf8');
                }
                const vars = {};
                devVarsContent.split('\n').forEach(line => {
                    const parts = line.split('=');
                    if (parts.length >= 2) {
                        vars[parts[0].trim()] = parts.slice(1).join('=').trim();
                    }
                });
                vars['COGNITO_REFRESH_TOKEN'] = refreshToken;
                vars['COGNITO_DEVICE_KEY'] = deviceKey;

                const newContent = Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\n');
                fs.writeFileSync('.dev.vars', newContent);
                console.log("→ .dev.vars (ローカル開発用環境変数) を自動更新しました。");

                // 3. 本番環境の Wrangler Secrets へ登録
                try {
                    console.log("\n>>> Cloudflare Workers (本番環境) のシークレットを更新中...");
                    
                    // 標準入力を通じて改行なしで確実に wrangler に渡す
                    execSync(`npx wrangler secret put COGNITO_REFRESH_TOKEN`, {
                        input: refreshToken,
                        stdio: ['pipe', 'inherit', 'inherit']
                    });
                    
                    execSync(`npx wrangler secret put COGNITO_DEVICE_KEY`, {
                        input: deviceKey,
                        stdio: ['pipe', 'inherit', 'inherit']
                    });
                    
                    console.log("✅ 本番環境のシークレット更新が完了しました！");
                } catch (e) {
                    console.warn("\n⚠️  本番環境へのシークレット登録に失敗しました。");
                    console.warn("   Wrangler にログインしていないか、wrangler.toml の設定に問題がある可能性があります。");
                }
            }
            
            rl.close();
        },
        onFailure: function(err) {
            console.error("\n❌ エラーが発生しました:", err.message || err);
            rl.close();
        },
        customChallenge: async function(challengeParameters) {
            console.log("\n✅ 認証コードを送信しました。");
            const code = await askQuestion("メールに届いた4桁の認証コード: ");
            
            // チャレンジの回答を送信
            cognitoUser.sendCustomChallengeAnswer(code, this);
        }
    });
}

main().catch(err => {
    console.error(err);
    rl.close();
});
