# Technical notes

There is no build step: `auto-messenger.js` is the readable source.

## Distra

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

## Discord

Sending and the message box are Discord's own code. They were read in a public copy of the Discord 354.1 app code, [Wumpus-Central/discord-mobile-datamining](https://github.com/Wumpus-Central/discord-mobile-datamining/tree/b8ed561e40dc063effb02bd51f40210ee2f7c159). The message box functions were also found in version 361.7.

| Used for | API | Source in that copy |
| --- | --- | --- |
| Sending the message | `sendMessage(channelId, message, waitForChannel, options)` | `discord_app/actions/MessageActionCreators.tsx` |
| Finding the message box | `getBestActiveInputForChannelId(channelId)`, `getChatInputRef(channelId, 0)` | `discord_app/utils/native/ChatInputUtils.tsx` |
| Reading and filling it | `getText()`, `setText(text)`, `insertText(text, start, space, nodes, end)` | `discord_app/modules/chat_input/native/useChatInputRefs.tsx` |
| Draft before the channel opens | `saveDraft(channelId, text, 0)` | `discord_app/actions/DraftActionCreators.tsx` |
| Reading the draft | `DraftStore.getDraft(channelId, 0)` | `discord_app/stores/DraftStore.tsx` |
| Not touching a message being edited | `EditMessageStore.getEditingMessage(channelId)` | `discord_app/modules/chat_input/native/useChatInputRefs.tsx` |

Two other plugins use the same message box functions: [TapTap in rain](https://github.com/ra1ncord/rain/blob/1267359794af28f118241555b8b29c8f4b6e3b07/src/plugins/taptap/index.ts) (`getChatInputRef`, `insertText`) and [Better Chatbox in duskcord](https://github.com/duskcord/duskcord/blob/01c97142e1cd4819fb10e58d0966ffef3b25d838/bundle/plugins/better-chatbox/actions.ts) (`getText`, `setText`, `insertText`).

`AppState`, `Platform` and the multi-line `TextInput` are standard React Native. The permission name `SEND_MESSAGES` comes from Discord's public documentation. If that name is missing, the permission check is skipped.

## Known limits

- Each send is tried once, so a message is not posted twice.
- When filling in, the message can be saved as the channel's draft just before the channel opens, only when that draft is empty.
- If the plugin cannot read the message box, it does not touch it.
- Distra ignores errors when it writes settings to the phone, so the plugin cannot always tell you that saving failed.
- The settings page is black in Discord's dark themes. The rows keep the colors of your Discord theme.
