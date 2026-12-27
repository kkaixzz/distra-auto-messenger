# Auto Messenger

**Scheduled messages for Discord on iPhone.** A plugin for [Distra](https://github.com/Distra-client/Distra-iOS), the Discord mod for iOS.

Save a message, pick a channel, choose how often. Auto Messenger sends it from your account while Discord is open, or fills in the message box so you can press Send yourself.

[Install](#install) · [Use](#use) · [FAQ](#faq) · [License](#license) · [Report a problem](https://github.com/kkaixzz/distra-auto-messenger/issues)

> [!WARNING]
> **Your account is at risk.** Discord does not allow automated messages from personal accounts, or client mods, and can suspend or ban accounts for either. Short intervals and repeated text make that more likely. Only post where the server allows it, and never use this for spam. You use it at your own risk.

## Features

- **Send automatically:** posts your saved message on a schedule.
- **Fill only:** opens the channel and fills in the message, and you press Send.
- **Saved messages:** keep several and switch between them.
- **Flexible schedule:** 5, 10, 15 or 30 minutes, 1 hour, or a custom interval up to 7 days.
- **No pile-ups:** if you miss several times, one message is sent when you come back.
- **Stops on problems:** if Discord refuses a message or you lose access to the channel, the schedule stops and tells you why.
- **Does not read your login:** it calls Discord's own send function inside the app.
- **Readable source:** one JavaScript file, with no build step.

## Install

You need Discord with [Distra](https://github.com/Distra-client/Distra-iOS) already installed.

1. Copy this URL:

   ```
   https://raw.githubusercontent.com/kkaixzz/distra-auto-messenger/main/auto-messenger.js
   ```

2. In Discord, open **Settings**, then Distra's **Plugins** page.
3. Tap **Install from URL**, paste the URL and tap **Install**.
4. Tap **Auto Messenger**, then **Settings**.

Distra lists the plugin as type "Enmity". That is normal.

## Use

1. Tap **Add message**, write your message and tap **Save**. Tap a saved message and choose **Use this message** to select it.
2. Tap **Server**, then choose a server and a channel.
3. Under **Repeat every**, choose an interval.
4. Tap **Test send now**. This really posts the message once.
5. Tap **Start**. The first message goes out after one full interval. Tap **Stop** to end it.

To press Send yourself, turn off **Send automatically** and try it with **Test fill now**. To be asked before the channel opens, also turn off **Open the channel automatically**.

## Update

Open Distra's **Plugins** page, tap **Auto Messenger**, then **Check for update**. If the new version does not show, wait five minutes and try again.

Do not uninstall to update: that deletes your saved messages.

If you are coming from 1.1.0 or older, **Send automatically** is on after the update. A schedule that is already running will start sending.

## FAQ

**Does it work when Discord is closed?**
No. iOS pauses the app in the background, so Discord has to be open on your screen.

**Can I get banned?**
Yes, it is possible. See the warning at the top.

**Do mentions and custom emoji work?**
No. Text is sent exactly as saved, so `@someone` and `:name:` stay plain text.

**Will it overwrite something I am typing?**
Sending does not touch the message box. When filling in, the plugin asks before adding to existing text and never deletes it.

**Does the schedule survive a restart?**
Yes. It continues from the saved time.

**It stopped working after a Discord update.**
Discord updates can change the parts of the app this plugin uses. Please report it.

## Report a problem

Tap **Test send now** or **Test fill now**, then **Copy test report**, and paste the report into a [new issue](https://github.com/kkaixzz/distra-auto-messenger/issues/new). It contains versions and steps. It leaves out your messages, server and channel names, ids and account data.

## More

- [Changelog](CHANGELOG.md)
- [Technical notes](TECHNICAL.md): the Distra and Discord functions this plugin uses

## License

Copyright (c) 2026 wan2cry. All rights reserved. You may install and use the plugin for yourself. Copying, changing or sharing it needs written permission first: send a direct message to [u/wan2cry](https://www.reddit.com/user/wan2cry) on Reddit. See [LICENSE](LICENSE) for the full terms.

This is an unofficial project. It is not affiliated with Discord or Distra.
