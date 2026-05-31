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

## ドキュメント

セットアップ方法、環境変数の設定、API の仕様、および iOS「ショートカット」との連携手順については、以下のドキュメントを参照してください。

*   **[セットアップ & 利用ガイド (SETUP.md)](SETUP.md)**

---

## ディレクトリ構造

*   `src/worker.js`: Cloudflare Worker の本体プログラム。認証、トークン更新、WebSocket通信の中継。
*   `get_token.js`: AWS Cognito への初回認証およびデバイス確認（SRP）、Cloudflare シークレットへの自動登録を行う Node.js スクリプト。
*   `wrangler.toml`: Cloudflare Workers の設定ファイル (公開情報のみ)。
*   `.github/workflows/deploy.yml`: GitHub Actions の自動デプロイ定義ファイル。
*   `package.json`: 依存関係定義。
*   `.gitignore`: 機密ファイル（`.dev.vars`, `*.txt`）が GitHub に公開されないよう設定。
