# Auto Messenger

**Scheduled messages for Discord on iPhone.** A plugin for [Distra](https://github.com/Distra-client/Distra-iOS), the Discord mod for iOS.

Save your messages, pick a channel, choose how often. Auto Messenger sends them from your account while Discord is open, or fills in the message box so you can press Send yourself.

> [!WARNING]
> **Your account is at risk.** Automated sending from a personal account breaks Discord's rules and can get your account banned. Client mods break them too. You use this at your own risk. The developer is not responsible for bans or other losses. Short intervals and repeated text make a ban more likely. Only post where the server allows it, and never use this for spam.

[Install](#install) · [Use](#use) · [How the split works](#how-the-split-works) · [FAQ](#faq) · [License](#license) · [Report a problem](https://github.com/kkaixzz/distra-auto-messenger/issues)

## Features

- **Several messages in one schedule:** sent in your order, spread evenly over the interval.
- **Several schedules:** each with its own channel, messages and interval.
- **Send automatically:** posts your saved messages on a schedule.
- **Fill only:** opens the channel and fills in the message, and you press Send.
- **Flexible interval:** 5, 10, 15 or 30 minutes, 1 hour, or a custom interval up to 7 days.
- **Safety limits:** an optional daily send limit and quiet hours for each schedule.
- **Send history:** what was sent, where, when, and any errors.
- **No pile-ups:** if you miss several sends, each schedule sends only the next message when you come back.
- **Stops on problems:** if Discord refuses a message or you lose access to the channel, that schedule stops and tells you why.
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

1. Tap **Add schedule**.
2. Tap **Server**, then choose a server and a channel.
3. Tap **Write new message** (or **Add saved message**). Add as many as you want. Tap a message in the list to move, edit or remove it.
4. Under **Repeat every**, choose an interval.
5. Tap **Test send now**. This really posts one message once.
6. Tap **Start**. The first time, read the notice and tap **I understand**. Tap **Stop** to end the schedule.

To press Send yourself, turn off **Send automatically** on the first page and try it with **Test fill now**. To be asked before the channel opens, also turn off **Open the channel automatically**.

## How the split works

A schedule has one channel, one interval and an ordered list of messages. The gap between two sends is the interval divided by the number of messages.

Example: **every 30 minutes** with **3 messages** is one message every 10 minutes. If you tap **Start** at 12:00:

| Time | Sent |
| --- | --- |
| 12:10 | Message 1 |
| 12:20 | Message 2 |
| 12:30 | Message 3 |
| 12:40 | Message 1 |
| 12:50 | Message 2 |

So each message repeats every 30 minutes. The spacing is fixed: there is no randomness and your text is not changed.

**Split limit:** the gap is never shorter than 1 minute. 30 minutes can hold at most 30 messages. If a message or a shorter interval would break this, the plugin refuses it and tells you why.

## Safety limits

- **Daily send limit:** the most messages a schedule sends in one day. When it is reached, the schedule waits until midnight. Test sends do not count.
- **Quiet hours:** nothing is sent between the two times you set, for example 10:00 PM to 8:00 AM. The schedule continues when they end.

Both use your phone's time. Changing the interval or a limit while a schedule runs makes it wait one new gap.

## Update

Open Distra's **Plugins** page, tap **Auto Messenger**, then **Check for update**. If the new version does not show, wait five minutes and try again.

Do not uninstall to update: that deletes your saved messages.

Coming from 1.2.0 or older: your saved messages are kept, and your channel, interval and message in use become the first schedule. It does not start by itself. Open it and tap **Start**.

## FAQ

**Does it work when Discord is closed?**
No. iOS pauses the app in the background, so Discord has to be open on your screen.

**Can I get banned?**
Yes, it is possible. See the warning at the top.

**Do mentions and custom emoji work?**
No. Text is sent exactly as saved, so `@someone` and `:name:` stay plain text.

**Will it overwrite something I am typing?**
Sending does not touch the message box. When filling in, the plugin asks before adding to existing text and never deletes it.

**Does a schedule survive a restart?**
Yes. It continues from the saved time, with the next message in order.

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
