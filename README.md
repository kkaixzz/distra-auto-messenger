# Auto Messenger

A plugin for [Distra](https://github.com/Distra-client/Distra-iOS), the Discord mod for iOS.

It reminds you on a schedule, opens the channel you picked and puts your saved message in the message box. **You always press Send yourself.** The plugin has no code that sends messages, reads your login or talks to Discord's servers.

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

## Use

1. Tap **Add message**, write your message and tap **Save**. You can save several. Tap one to edit it, delete it or choose it with **Use this message**.
2. Tap **Server**, choose a server, then choose a channel.
3. Under **Repeat every**, choose 5, 10, 15 or 30 minutes, 1 hour, or **Custom** (1 minute to 7 days).
4. Tap **Try it now** to check that the channel opens and the message is filled in.
5. Tap **Start**. **Status** shows the countdown to the next reminder. **Stop** ends it.

When it is time you see a short notice, the channel opens and your message is filled in. Read it and press Send. To be asked first, turn off **Open the channel automatically**.

## Good to know

- **Reminders show only while Discord is open.** iOS pauses the app in the background, and Distra has no way for plugins to schedule real iPhone notifications. If you miss reminders, you see one "Missed reminder" when you come back, not a pile of them. For an alert while Discord is closed, use the iPhone's Reminders or Clock app next to this plugin.
- **Your own text is safe.** If the message box already has text, the plugin asks before it adds anything, and it never deletes your text.
- If the channel is deleted or you lose permission to write there, the schedule stops and tells you why.
- After a restart, the schedule continues from the saved time.
- Discord updates can change the parts of the app this plugin uses. If filling in fails, the plugin offers to copy the message so you can paste it. It needs a recent Discord version.
- Distra ignores errors when it writes settings to the phone, so the plugin cannot always tell you that saving failed.
- The page is black in Discord's dark themes. The rows keep the colors of your Discord theme.
- Discord does not allow client mods, and repeated messages can break a server's rules. Use it with care.

## Testing

The code was checked with stand-ins for Distra and Discord: scheduling, restarts, missed reminders, saving, settings pages, error cases and cleanup. It has **not** been tested on an iPhone.

## Where each API comes from

Everything was read in the Distra source at commit [`3fa2427`](https://github.com/Distra-client/Distra-iOS/tree/3fa2427b581e9e5ae5a06735b8a1c680e3de1fca).

| Used for | API | Source in Distra-iOS |
| --- | --- | --- |
| Loading a `.js` file, name and version | `window.enmity.plugins.registerPlugin` with `onStart`, `onStop`, `getSettingsPanel` | `src/plugins/flavors/enmity.ts`, `src/compat/enmity.ts` |
| Finding Discord modules | `window.distra.metro.findByProps`, `findByStoreName`, `common` | `src/index.ts`, `src/metro/index.ts`, `src/metro/common.ts` |
| Saved settings | `window.enmity.settings.get` and `set` | `src/compat/enmity.ts` |
| Notices | `window.vendetta.ui.toasts.showToast` | `src/compat/vendetta.ts`, `src/ui/toasts.ts` |
| Dialogs | React Native `Alert.alert` and `Alert.prompt` | `src/ui/alerts.ts` |
| Settings page | `TableRow`, `TableRowGroup`, `TableSwitchRow`, `Stack`, `Text` | `src/ui/components.ts`, `src/plugins/core/blockkeywords/SettingsPage.tsx` |
| Icons | `window.enmity.assets.getIDByName` | `src/compat/enmity.ts` |
| Opening a channel | `transitionTo("/channels/server/channel")` | `src/compat/native.ts`, `src/plugins/core/lastactive/index.tsx` |
| Filling the message box | `insertText(channelId, text)` on the module with `selectGIF` | `builtin-plugins/sources/amsryq__letup/plugins/HoldGIFSend/src/index.ts` |
| Reading existing text | `DraftStore.getDraft(channelId, 0)` | `builtin-plugins/sources/nexpid__RevengePlugins/src/plugins/message-preview/src/stuff/openPreview.tsx` |
| Servers and channels | `GuildStore.getGuilds`, `GuildChannelStore.getChannels` | `builtin-plugins/sources/ApexTeamPL__Apex-Plugins/plugins/ReadAll/src/ReadButton.tsx` |
| Current channel | `ChannelStore.getChannel`, `SelectedChannelStore.getChannelId` | `src/plugins/core/lastactive/index.tsx` |
| Permission check | `PermissionStore.can` with `constants.Permissions` | `builtin-plugins/sources/fres621__vendetta-plugins/plugins/ReactionBar/src/patches/ChatInputContextBar.tsx` |
| Knowing when Discord is connected | `FluxDispatcher` event `CONNECTION_OPEN` | `builtin-plugins/patches/shipwr3ckd__revengeplugin.patch` |

Two parts are not shown in Distra's source: `AppState` and the multi-line `TextInput` are standard React Native, and the permission name `SEND_MESSAGES` comes from Discord's public documentation. If that name is missing, the permission check is skipped.

There is no build step: `auto-messenger.js` is the readable source.
