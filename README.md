# Auto Messenger

A plugin for [Distra](https://github.com/Distra-client/Distra-iOS), the Discord mod for iOS.

It sends your saved message to the channel you picked, on a schedule, from your own account. Turn off **Send automatically** and it only opens the channel and fills in the message, so you press Send yourself. The plugin does not read your login: it calls Discord's own send function inside the app.

> **Risk:** Discord does not allow automated messages from personal accounts and can suspend or ban accounts for it. Short intervals and repeated text make that more likely. Only post where the server allows it.

## Install on iPhone

Install URL:

```
https://raw.githubusercontent.com/kkaixzz/distra-auto-messenger/main/auto-messenger.js
```

1. Copy the URL above.
2. In Discord, open Settings, then Distra's Plugins page.
3. Tap **Install from URL**, paste the URL and tap **Install**.
4. Tap **Auto Messenger** in the list of installed plugins, then tap **Settings**.

Distra lists the plugin as type "Enmity". That is normal: it is the loader Distra uses for every single `.js` file.

## Update

1. In Discord, open Settings, then Distra's Plugins page, then **Auto Messenger**.
2. Tap **Check for update**. Distra downloads the new file and restarts the plugin.
3. Check that **Version** shows 1.2.0. If it does not, wait five minutes and try again.

Do not uninstall: that deletes your saved messages. Updating keeps them.

**Send automatically** is on after updating to 1.2.0. A schedule that was already running keeps running and will send.

## Use

1. Tap **Add message**, write your message and tap **Save**. You can save several. Tap one to edit it, delete it or choose it with **Use this message**.
2. Tap **Server**, choose a server, then choose a channel.
3. Under **Repeat every**, choose 5, 10, 15 or 30 minutes, 1 hour, or **Custom** (1 minute to 7 days).
4. Tap **Test send now**. This really sends the message once.
5. Tap **Start**. The first message goes out after one full interval. **Status** shows the countdown. **Stop** ends it.

With **Send automatically** off, use **Test fill now** instead. When it is time the channel opens and your message is filled in. To be asked first, turn off **Open the channel automatically**.

## If it does not work

Tap **Test send now** or **Test fill now**, then **Copy test report**, and share the report. It lists the plugin, Distra, Discord and iOS versions and which steps worked. It never contains your messages, server or channel names, ids or account data.

## Good to know

- **It works only while Discord is open.** iOS pauses the app in the background. If you miss several times, one message is sent when you come back, not a pile of them.
- Sending does not open the channel or touch text you are typing.
- Each send is tried once, so a message is not posted twice. If Discord refuses it, the schedule stops and tells you why.
- Text is sent exactly as saved. Names like `@someone` and custom emoji like `:name:` are not turned into real mentions or emoji.
- When filling in: if the message box already has text, the plugin asks before it adds anything, and it never deletes your text. If it cannot read the box, it does not touch it.
- When filling in: the message can be saved as the channel's draft just before the channel opens, only when that draft is empty.
- If the channel is deleted or you lose permission to write there, the schedule stops and tells you why.
- After a restart, the schedule continues from the saved time.
- Discord updates can change the parts of the app this plugin uses.
- Distra ignores errors when it writes settings to the phone, so the plugin cannot always tell you that saving failed.
- The page is black in Discord's dark themes. The rows keep the colors of your Discord theme.
- Discord does not allow client mods.

## Changes

**1.2.0**

- New: **Send automatically**, on by default. Sends the message from your account when it is time.
- New: **Test send now**.

**1.1.0**

- Fixed: "Could not fill the message box". Version 1.0.0 used a text function from an older Discord. It is not in the Discord version Distra is built for, so there was nothing to call. The plugin now uses the message box's own functions.
- It waits up to 10 seconds for the message box, tries up to 3 times and checks that the text is really there.
- New: **Test fill now** and **Copy test report**.

**1.0.0**

- First version.

## Testing

Version 1.1.0 was checked with stand-ins for Distra and Discord. The sending code in 1.2.0 was written against Discord 354.1's own code and has **not** been run yet, on an iPhone or with stand-ins.

## Where each API comes from

Distra was read at commit [`3fa2427`](https://github.com/Distra-client/Distra-iOS/tree/3fa2427b581e9e5ae5a06735b8a1c680e3de1fca), which is built for Discord 354.

| Used for | API | Source in Distra-iOS |
| --- | --- | --- |
| Loading a `.js` file, name and version | `window.enmity.plugins.registerPlugin` with `onStart`, `onStop`, `getSettingsPanel` | `src/plugins/flavors/enmity.ts`, `src/compat/enmity.ts` |
| Finding Discord modules | `window.distra.metro.findByProps`, `findByStoreName`, `common` | `src/index.ts`, `src/metro/index.ts`, `src/metro/common.ts` |
| Versions in the test report | `window.distra.version`, `window.distra.loader.discord` | `src/index.ts` |
| Saved settings | `window.enmity.settings.get` and `set` | `src/compat/enmity.ts` |
| Notices | `window.vendetta.ui.toasts.showToast` | `src/compat/vendetta.ts`, `src/ui/toasts.ts` |
| Dialogs | React Native `Alert.alert` and `Alert.prompt` | `src/ui/alerts.ts` |
| Settings page | `TableRow`, `TableRowGroup`, `TableSwitchRow`, `Stack`, `Text` | `src/ui/components.ts`, `src/plugins/core/blockkeywords/SettingsPage.tsx` |
| Icons | `window.enmity.assets.getIDByName` | `src/compat/enmity.ts` |
| Opening a channel | `transitionTo("/channels/server/channel")` | `src/compat/native.ts`, `src/plugins/core/lastactive/index.tsx` |
| Servers and channels | `GuildStore.getGuilds`, `GuildChannelStore.getChannels` | `builtin-plugins/sources/ApexTeamPL__Apex-Plugins/plugins/ReadAll/src/ReadButton.tsx` |
| Current channel | `ChannelStore.getChannel`, `SelectedChannelStore.getChannelId` | `src/plugins/core/lastactive/index.tsx` |
| Permission check | `PermissionStore.can` with `constants.Permissions` | `builtin-plugins/sources/fres621__vendetta-plugins/plugins/ReactionBar/src/patches/ChatInputContextBar.tsx` |
| Knowing when Discord is connected | `FluxDispatcher` event `CONNECTION_OPEN` | `builtin-plugins/patches/shipwr3ckd__revengeplugin.patch` |

Sending and the message box are Discord's own code, not Distra's. They were read in a public copy of the Discord 354.1 app code, [Wumpus-Central/discord-mobile-datamining](https://github.com/Wumpus-Central/discord-mobile-datamining/tree/b8ed561e40dc063effb02bd51f40210ee2f7c159), and the message box functions were also found in version 361.7.

| Used for | API | Source in that copy |
| --- | --- | --- |
| Sending the message | `sendMessage(channelId, message, waitForChannel, options)` | `discord_app/actions/MessageActionCreators.tsx` |
| Finding the message box | `getBestActiveInputForChannelId(channelId)`, `getChatInputRef(channelId, 0)` | `discord_app/utils/native/ChatInputUtils.tsx` |
| Reading and filling it | `getText()`, `setText(text)`, `insertText(text, start, space, nodes, end)` | `discord_app/modules/chat_input/native/useChatInputRefs.tsx` |
| Draft before the channel opens | `saveDraft(channelId, text, 0)` | `discord_app/actions/DraftActionCreators.tsx` |
| Reading the draft | `DraftStore.getDraft(channelId, 0)` | `discord_app/stores/DraftStore.tsx` |
| Not touching a message being edited | `EditMessageStore.getEditingMessage(channelId)` | `discord_app/modules/chat_input/native/useChatInputRefs.tsx` |

Two other current plugins use the same message box functions: [TapTap in rain](https://github.com/ra1ncord/rain/blob/1267359794af28f118241555b8b29c8f4b6e3b07/src/plugins/taptap/index.ts) (`getChatInputRef`, `insertText`) and [Better Chatbox in duskcord](https://github.com/duskcord/duskcord/blob/01c97142e1cd4819fb10e58d0966ffef3b25d838/bundle/plugins/better-chatbox/actions.ts) (`getText`, `setText`, `insertText`).

`AppState`, `Platform` and the multi-line `TextInput` are standard React Native, and the permission name `SEND_MESSAGES` comes from Discord's public documentation. If that name is missing, the permission check is skipped.

There is no build step: `auto-messenger.js` is the readable source.
