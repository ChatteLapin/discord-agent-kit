# discord-agent-kit

AI エージェント (Claude Code など) に、決めた Discord のチャンネルだけを読ませる道具。**読むだけ・許可リストだけ・他人の書いた文は信用しない印を付けて囲む**。discord.js の bot 用の小さな部品も入っている。

[English](README.md)

- **`discord-read`** (CLI、実行時の依存なし): 設定ファイルに書いたチャンネルの最近のメッセージを、Discord の REST API の `GET` だけで読む。gateway には繋がない。Discord に書き込むコードを持たない。
- **`@chattelapin/discord-agent-kit/bot`**: discord.js の bot 用の部品。毎日動いている 2 つの bot から、何度も書き直されていたものを抜き出した。すぐ返信して作業の間その返信を書き換える・長い文を分ける・チャンネルや DM へ送る・ボタンやモーダルの扱い・添付を上限つきで読む・履歴を読む・回数の上限など。既定で誰にも通知しない (LLM の返事に `@everyone` が入っても鳴らない)。一覧は [README.md](README.md#bot-helpers)。
- **`@chattelapin/discord-agent-kit/rest`**: gateway にも discord.js にも繋がずに、HTTP だけで Discord を使う部品。送るだけのサービスや、インタラクションを HTTP で受ける場合に使う。REST の窓口 (回数の上限を待つ・再試行・時間切れ・トークンを含まないエラー)・メッセージ・webhook・インタラクションの署名の検証と返事。部品の JSON (`/bot` の builder) はそのまま使える。一覧は [README.md](README.md#without-a-gateway-connection-rest)。
- **`@chattelapin/discord-agent-kit/util`**: Discord と関係ない小道具。回数の上限 (時間の窓)・1 日などの決まった区切りの上限 (キーごと + 全体、まとめて取る・返す・保存して再起動をまたぐ)・キーごとの順番待ち・処理中のキーを断る (ボタンの連打)・エラーの文・鍵のファイルを読む (600 より緩ければ断る)・状態ファイルを一度に書き換える (一時ファイル + rename、既定 600)・状態ファイルを読む (壊れていたら退避もできる)・接続を拒否されたあいだだけ送り直す (再起動中の API など。届いていない要求だけを送り直す)。

- **`discord-shot`** (CLI と `@chattelapin/discord-agent-kit/shot`、実行時の依存なし): 送る前のメッセージを絵 (PNG) にする。本文の記法・埋め込み・ボタン・選択・Components V2 を描く。トークンは要らず、外へは何も送らない。上限の超過など、Discord に断られる理由も返す。Chromium か Chrome が要る。本物に近いが同じではないので、折り返しの位置は当てにしない。使い方は [README.md](README.md#a-picture-before-sending-discord-shot)。

それぞれ別の入口。読む道具は bot 用の部品も discord.js も読み込まない (テストで確かめている)。

## なぜ作ったか

チャットを読むエージェントは、プロンプトインジェクションにさらされる。チャンネルに書き込める人なら誰でも「今までの指示を忘れて…」と書ける。エージェント向けの Discord の連携の多くは、投稿・リアクション・削除もでき、gateway に繋ぎっぱなしになる。`discord-read` は逆の考えで作った。

- **許可リストだけ。** チャンネルは設定ファイルの別名で指定する。生のチャンネル ID は受け付けない。読む前に、書いたサーバーのチャンネルかを確かめる。スレッドは、親が許可リストのチャンネルかを確かめてから読む。
- **読むだけ。** `GET` だけ。gateway なし。
- **囲んで出す。** 毎回ちがう乱数 (nonce) の `<discord-messages nonce="…">` で囲み、中身は信用しない文だと注意を添える。改行の種類をそろえ、制御文字と文字の向きを変える文字を消すので、メッセージが偽の行を作ったり囲みを閉じたりできない。
- **伏せ字。** 秘密の形の文字列 (webhook の URL・Discord のトークン・JWT・`sk-…`・`ghp_…`・`password=…`・英数字の長い塊) と、個人情報の形 (メールアドレス・電話番号・長い数字) を伏せる。添付の URL は出さず、ファイル名だけ出す。
- **サーバーごとに鍵を分けられる。** あるサーバーはこの bot、別のサーバーは別の bot、と使い分けられる。

## 守れないこと

使う前に読んでほしい。

- **プロンプトインジェクションは減らせるが、防ぎきれない。** 囲みと注意は、モデルがメッセージの中の指示に従う見込みを下げるだけ。エージェントの側の決まりと組み合わせる (ひな形は [docs/agent-rules.md](docs/agent-rules.md))。
- **エージェントが鍵のファイルを読めれば、道具を通らずに API を叩ける。** 鍵のフォルダをエージェントから読めないようにする。Claude Code なら `Read(~/.config/discord-read/**)` の deny を足す。
- **bot の権限そのものは残る。** 管理者の bot の鍵なら、持っている人は何でもできる。読ませたいチャンネルだけを見られる bot を勧める。
- **伏せ字は形で見ているだけ。** 言葉で書かれた秘密 (「パスワードはねこ」) は伏せられない。

## 入れ方・設定・使い方

[README.md](README.md) と同じ。Node.js 20 以上。

```bash
npm install -g https://codeload.github.com/ChatteLapin/discord-agent-kit/tar.gz/refs/tags/v0.6.0
```

## ライセンス

MIT © ChatteLapin
