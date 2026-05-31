# Sesame Hub 3 IR Proxy (Cloudflare Workers)

Sesame Hub 3 を使って、外部（iOSの「ショートカット」など）からシンプルな HTTP POST リクエスト経由で家電の赤外線（IR）リモコン操作を行うための Cloudflare Workers 用プロキシサーバーです。

## 概要

Sesame Hub 3 の赤外線送信機能は、AWS Cognito による認証と、常時接続の WebSocket 通信が必要となるため、iOS のショートカットアプリ等のシンプルな HTTP クライアントから直接操作するのは困難です。

このプロキシサーバーは、以下の中継処理を自動で行います。

```
[iOS ショートカット等]
      │ (HTTP POST /ir) ※シンプルな Bearer 認証
      ▼
[Cloudflare Worker]
      │
      ├─► [AWS Cognito] (REFRESH_TOKEN_AUTH で IDトークン を自動更新)
      │
      └─► [Sesame Gateway WebSocket] (WebSocket を開き、赤外線送信と状態更新をバッチ実行)
            ▼
      [Sesame Hub 3] ──(赤外線発信)──► 家電 (テレビ/エアコン等)
```

---

## 前提条件

1.  **Cloudflare アカウント**: Workers がデプロイできる環境
2.  **Node.js**: v18.0.0 以上 (ローカルのセットアップで使用)
3.  **Sesame アカウント情報**: メールアドレスと、アプリ内に登録されている操作対象の機器 ID

---

## セットアップ手順

### 1. 依存関係のインストール
プロジェクトのルートディレクトリで、必要なパッケージをインストールします。

```bash
npm install
```

### 2. Wrangler へのログイン
Cloudflare Workers へのデプロイや、シークレット登録に必要な認証を行います。

```bash
npx wrangler login
```

ブラウザが開くので、Cloudflare のアカウントでログインしてください。

### 3. Cognito トークンとデバイスキーの取得・登録
Sesame の AWS Cognito は、不正アクセス防止のため **SRP（Secure Remote Password）** によるデバイス確認が必須となっています。この複雑な署名計算を自動で行うための Node.js スクリプトを用意しています。

以下のコマンドを実行し、対話式プロンプトに従って認証を行います。

```bash
node get_token.js
```

**入力項目:**
1.  Sesame アカウントのメールアドレス
2.  登録メールアドレスに届く 4桁の認証コード

**スクリプトが自動で行うこと:**
*   AWS Cognito へのサインイン要求
*   SRP署名を用いたデバイス確認（`ConfirmDevice`）の自動実行
*   成功時、以下への自動登録・更新：
    *   ローカル検証用ファイル: `refresh_token.txt` / `device_key.txt` (Gitには追加されません)
    *   ローカル開発用環境変数ファイル `.dev.vars` の `COGNITO_REFRESH_TOKEN` / `COGNITO_DEVICE_KEY` を自動更新 (Gitには追加されません)
    *   **Cloudflare Workers 本番環境のシークレット** (`COGNITO_REFRESH_TOKEN` / `COGNITO_DEVICE_KEY`) を `wrangler secret put` で直接更新

> [!NOTE]
> `COGNITO_REFRESH_TOKEN` と `COGNITO_DEVICE_KEY` はこのスクリプトのみが管理します。
> トークンが失効した場合は `node get_token.js` を再実行してください。

---

### 4. GitHub Secrets への機密情報の登録
GitHub にリポジトリをプッシュすると、GitHub Actions により自動的に Cloudflare Workers へデプロイされます。その際に使用するシークレットを登録します。

GitHub のリポジトリ画面から、**Settings > Secrets and variables > Actions** に進み、**New repository secret** から以下の変数を登録してください。

#### ① Cloudflare デプロイ用の認証トークン
*   **名前**: `CLOUDFLARE_API_TOKEN`
*   **値**: Cloudflare ダッシュボードの「マイプロファイル > APIトークン > トークンを作成する」から、**「Cloudflare Workers の編集」** テンプレートを選択して発行したトークン。

#### ② Sesameおよびプロキシの機密情報
以下の値をそれぞれ登録します。

| シークレット名 | 説明 |
| :--- | :--- |
| `WEBSOCKET_URL` | WebSocket 接続先 URL (Safari等の開発者ツールで確認したもの) |
| `HUB3_DEVICE_ID` | Hub 3 のデバイスID (UUID) |
| `IR_DEVICE_UUID` | 操作したい赤外線リモコン(IR)自体のUUID |
| `IR_COMMAND_ON` | 送信したい赤外線コード(ON) |
| `IR_COMMAND_OFF` | 送信したい赤外線コード(OFF) |
| `AUTH_SECRET` | プロキシにアクセスするための任意のAPIキー (ご自身で決めた任意の安全な英数字文字列) |

> [!IMPORTANT]
> `COGNITO_REFRESH_TOKEN` と `COGNITO_DEVICE_KEY` は、`node get_token.js` が直接 Cloudflare に登録・更新を行います。
> **GitHub Secrets には登録しないでください。** GitHub Actions によるデプロイの際に古い値で上書きされ、認証エラーの原因になります。

---

### 5. 自動デプロイの実行
GitHub Secrets の登録が完了したら、Git でコミットして `main` ブランチにプッシュするだけで、自動的に Cloudflare Workers へ本番デプロイが完了します。

```bash
git add .
git commit -m "Initial deploy"
git push origin main
```

---

## ローカル開発環境での動作確認 (任意)
ローカル環境で動作確認（`npm run dev`）を行う場合は、プロジェクトルートの `.dev.vars` を使用します。
`node get_token.js` が `COGNITO_REFRESH_TOKEN` と `COGNITO_DEVICE_KEY` を自動更新するため、残りの変数を手動で追記してください。

```ini
# get_token.js が自動更新するため手動設定不要
COGNITO_REFRESH_TOKEN=...
COGNITO_DEVICE_KEY=...

# 以下は手動で設定が必要
WEBSOCKET_URL=wss://...
HUB3_DEVICE_ID=...
IR_DEVICE_UUID=...
IR_COMMAND_ON=...
IR_COMMAND_OFF=...
AUTH_SECRET=...
```

---

## API 仕様

### POST `/ir`
赤外線信号を送信します。

*   **URL**: `https://<your-worker-url>.workers.dev/ir`
*   **Method**: `POST`
*   **Headers**:
    *   `Authorization`: `Bearer <YOUR_AUTH_SECRET>`
    *   `Content-Type`: `application/json`
*   **Body**:
    ```json
    {
      "action": "on"
    }
    ```
    `action` には `"on"` または `"off"` を指定します。

**レスポンス例 (成功時):**
```json
{
  "ok": true,
  "action": "on",
  "result": "success"
}
```

---

## iOS「ショートカット」での連携方法

iPhone や iPad の「ショートカット」アプリから操作するには、以下のようにアクションを追加します。

1.  **「URL」アクション**を追加:
    *   値に `https://<your-worker-url>.workers.dev/ir` を入力。
2.  **「URLの内容を取得」アクション**を追加:
    *   方法: `POST`
    *   ヘッダ:
        *   `Authorization`: `Bearer <YOUR_AUTH_SECRET>`
        *   `Content-Type`: `application/json`
    *   要求本文 (JSON):
        *   キー `action` に対して テキスト `on` (または `off`)
3.  このショートカットに「テレビをつけて」「電気を消して」などの名前をつければ、Siri から直接呼び出せます。

---

## トークン再取得について

Cognito のリフレッシュトークンには有効期限（デフォルト30日）があります。期限切れで赤外線操作が失敗するようになった場合は、以下を再実行してください。

```bash
node get_token.js
```

スクリプトがローカルの `.dev.vars` と、Cloudflare の本番シークレットを自動で更新します。

---

## ディレクトリ構造

*   `src/worker.js`: Cloudflare Worker の本体プログラム。認証、トークン更新、WebSocket通信の中継。
*   `get_token.js`: AWS Cognito への初回認証およびデバイス確認（SRP）、Cloudflare シークレットへの自動登録を行う Node.js スクリプト。
*   `wrangler.toml`: Cloudflare Workers の設定ファイル (公開情報のみ)。
*   `.github/workflows/deploy.yml`: GitHub Actions の自動デプロイ定義ファイル。
*   `package.json`: 依存関係定義。
*   `.gitignore`: 機密ファイル（`.dev.vars`, `*.txt`）が GitHub に公開されないよう設定。
