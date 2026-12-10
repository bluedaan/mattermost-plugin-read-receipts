# Read Receipts for Mattermost

Sent / seen ticks on your own messages in direct and group messages, like Microsoft Teams or WhatsApp.

| Tick | Meaning |
|---|---|
| 🕓 | sending |
| ✓ | sent |
| grey ✓✓ + number | seen by some members of a group message (the number says how many) |
| blue ✓✓ | seen by everyone |

Hover over the ticks to see who has seen the message and when.

## How it works

- Ticks show only on **your own** messages, and only in **direct and group messages**. Channels are not affected.
- Mattermost already stores when each member last viewed a channel, but its REST API hides that value for other members. The plugin's server part reads it and serves it only to members of that conversation; everyone else gets 403.
- When someone opens a conversation, the sender's ticks update at once over the websocket. People reading on the mobile app are picked up by a refresh every 15 seconds.
- Web and desktop app only. Plugins do not run in the Mattermost mobile app, so mobile users don't *see* ticks. They still *count* as having seen a message.

## Install

Download `com.pharamila.readreceipts-<version>.tar.gz` from [Releases](../../releases) and upload it in **System Console → Plugins → Plugin Management**. Linux amd64 and arm64 servers.

## Build from source

```bash
bash build.sh          # needs Node (npx esbuild) and Docker (Go build)
```

The package is written to `dist/`.

## Companion plugins

- [Community](https://github.com/bluedaan/mattermost-plugin-community): a Teams-style community page and Persian/RTL support
- [File Manager](https://github.com/bluedaan/mattermost-plugin-file-manager)
- [Voice Messages](https://github.com/bluedaan/mattermost-plugin-voice-messages)
- [Calendar (fork for Mattermost 12)](https://github.com/bluedaan/mattermost-plugin-calendar)

## License

MIT

---

### فارسی

این افزونه روی پیام‌های خودتان در چت خصوصی و گروهی تیک «ارسال شد / دیده شد» می‌گذارد، مثل Teams:
- ✓ یعنی ارسال شد.
- ✓✓ خاکستری با عدد یعنی چند نفر از گروه دیده‌اند.
- ✓✓ آبی یعنی همه دیده‌اند.

با بردن ماوس روی تیک‌ها معلوم می‌شود چه کسی و کی پیام را دیده. تیک‌ها فقط در نسخه‌ی وب و دسکتاپ نمایش داده می‌شوند.
