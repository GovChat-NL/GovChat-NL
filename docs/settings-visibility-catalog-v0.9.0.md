# Complete settings visibility catalog (LibreChat v0.9.0)

Generated from the pinned upstream v0.9.0 registry and reviewed composite controls by [build-settings-catalog.v0.9.0.cjs](../scripts/build-settings-catalog.v0.9.0.cjs). Applies only to the opt-in LibreChat v0.9.0 route; the default v0.8.8 catalog is [settings-visibility-catalog.md](settings-visibility-catalog.md).
See [the opt-in route](librechat-v0.9.0.md) (Dutch) and [deployment and value contracts](settings-visibility.md).

**87 native entries, 50 nested targets, 8 tabs and 24 sections.**
All rows are visibility-only. Values are exact true/false; empty/unset uses the default. Parent hiding takes precedence. Showing an entry cannot grant native permissions or enable a feature.

| Tab / section | Native ID | Environment variable | Default | Original native condition |
| --- | --- | --- | --- | --- |
| general / appearance | theme | GOVCHAT_SETTINGS_ITEM_THEME_VISIBLE | true | Always (native component conditions may still apply) |
| general / appearance | language | GOVCHAT_SETTINGS_ITEM_LANGUAGE_VISIBLE | true | Always (native component conditions may still apply) |
| general / appearance | fontSize | GOVCHAT_SETTINGS_ITEM_FONT_SIZE_VISIBLE | true | Always (native component conditions may still apply) |
| general / appearance | uiScale | GOVCHAT_SETTINGS_ITEM_UI_SCALE_VISIBLE | true | Always (native component conditions may still apply) |
| general / appearance | chatDirection | GOVCHAT_SETTINGS_ITEM_CHAT_DIRECTION_VISIBLE | true | Always (native component conditions may still apply) |
| general / appearance | clockFormat | GOVCHAT_SETTINGS_ITEM_CLOCK_FORMAT_VISIBLE | true | Always (native component conditions may still apply) |
| general / appearance | weekStart | GOVCHAT_SETTINGS_ITEM_WEEK_START_VISIBLE | true | Always (native component conditions may still apply) |
| general / layout | sidebarContent | GOVCHAT_SETTINGS_ITEM_SIDEBAR_CONTENT_VISIBLE | true | Always (native component conditions may still apply) |
| general / layout | sidebarLabels | GOVCHAT_SETTINGS_ITEM_SIDEBAR_LABELS_VISIBLE | true | Always (native component conditions may still apply) |
| general / layout | maximizeChatSpace | GOVCHAT_SETTINGS_ITEM_MAXIMIZE_CHAT_SPACE_VISIBLE | true | Always (native component conditions may still apply) |
| general / layout | centerFormOnLanding | GOVCHAT_SETTINGS_ITEM_CENTER_FORM_ON_LANDING_VISIBLE | true | Always (native component conditions may still apply) |
| general / layout | showLia | GOVCHAT_SETTINGS_ITEM_SHOW_LIA_VISIBLE | true | ctx.mascotAllowed |
| general / layout | showScrollButton | GOVCHAT_SETTINGS_ITEM_SHOW_SCROLL_BUTTON_VISIBLE | true | Always (native component conditions may still apply) |
| general / layout | sessionRailAutoOpen | GOVCHAT_SETTINGS_ITEM_SESSION_RAIL_AUTO_OPEN_VISIBLE | true | ctx.sessionRailAutoOpenAllowed |
| general / layout | mobileDrawerStrip | GOVCHAT_SETTINGS_ITEM_MOBILE_DRAWER_STRIP_VISIBLE | true | Always (native component conditions may still apply) |
| general / layout | chatTitleInTab | GOVCHAT_SETTINGS_ITEM_CHAT_TITLE_IN_TAB_VISIBLE | true | Always (native component conditions may still apply) |
| general / notifications | unseenTabBadge | GOVCHAT_SETTINGS_ITEM_UNSEEN_TAB_BADGE_VISIBLE | true | ctx.replyTabBadgeAllowed |
| general / notifications | replyNotifications | GOVCHAT_SETTINGS_ITEM_REPLY_NOTIFICATIONS_VISIBLE | true | ctx.replyNotificationsAllowed |
| general / notifications | replyNotificationSound | GOVCHAT_SETTINGS_ITEM_REPLY_NOTIFICATION_SOUND_VISIBLE | true | ctx.replyNotificationSoundAllowed |
| general / notifications | notificationPosition | GOVCHAT_SETTINGS_ITEM_NOTIFICATION_POSITION_VISIBLE | true | Always (native component conditions may still apply) |
| general / accessibility | keepScreenAwake | GOVCHAT_SETTINGS_ITEM_KEEP_SCREEN_AWAKE_VISIBLE | true | Always (native component conditions may still apply) |
| general / admin | adminPanel | GOVCHAT_SETTINGS_ITEM_ADMIN_PANEL_VISIBLE | true | ctx.adminPanelURL !== '' |
| chat / sending | enterToSend | GOVCHAT_SETTINGS_ITEM_ENTER_TO_SEND_VISIBLE | true | Always (native component conditions may still apply) |
| chat / sending | duringRunDefaultAction | GOVCHAT_SETTINGS_ITEM_DURING_RUN_DEFAULT_ACTION_VISIBLE | true | Always (native component conditions may still apply) |
| chat / sending | saveDrafts | GOVCHAT_SETTINGS_ITEM_SAVE_DRAFTS_VISIBLE | true | Always (native component conditions may still apply) |
| chat / sending | clientImageResize | GOVCHAT_SETTINGS_ITEM_CLIENT_IMAGE_RESIZE_VISIBLE | true | Always (native component conditions may still apply) |
| chat / sending | pasteLongTextAsFile | GOVCHAT_SETTINGS_ITEM_PASTE_LONG_TEXT_AS_FILE_VISIBLE | true | Always (native component conditions may still apply) |
| chat / commands | atCommand | GOVCHAT_SETTINGS_ITEM_AT_COMMAND_VISIBLE | false | Always (native component conditions may still apply) |
| chat / commands | plusCommand | GOVCHAT_SETTINGS_ITEM_PLUS_COMMAND_VISIBLE | true | ctx.hasMultiConvo |
| chat / commands | slashCommand | GOVCHAT_SETTINGS_ITEM_SLASH_COMMAND_VISIBLE | true | ctx.hasPrompts |
| chat / messages | enableUserMsgMarkdown | GOVCHAT_SETTINGS_ITEM_ENABLE_USER_MSG_MARKDOWN_VISIBLE | true | Always (native component conditions may still apply) |
| chat / messages | collapseLongUserMessages | GOVCHAT_SETTINGS_ITEM_COLLAPSE_LONG_USER_MESSAGES_VISIBLE | true | Always (native component conditions may still apply) |
| chat / messages | latexParsing | GOVCHAT_SETTINGS_ITEM_LATEX_PARSING_VISIBLE | true | Always (native component conditions may still apply) |
| chat / messages | showThinking | GOVCHAT_SETTINGS_ITEM_SHOW_THINKING_VISIBLE | true | Always (native component conditions may still apply) |
| chat / messages | smoothStreaming | GOVCHAT_SETTINGS_ITEM_SMOOTH_STREAMING_VISIBLE | true | Always (native component conditions may still apply) |
| chat / messages | copyRichText | GOVCHAT_SETTINGS_ITEM_COPY_RICH_TEXT_VISIBLE | true | Always (native component conditions may still apply) |
| chat / messages | autoExpandTools | GOVCHAT_SETTINGS_ITEM_AUTO_EXPAND_TOOLS_VISIBLE | true | Always (native component conditions may still apply) |
| chat / conversations | newChatSwitchToHistory | GOVCHAT_SETTINGS_ITEM_NEW_CHAT_SWITCH_TO_HISTORY_VISIBLE | true | Always (native component conditions may still apply) |
| chat / conversations | autoScroll | GOVCHAT_SETTINGS_ITEM_AUTO_SCROLL_VISIBLE | true | Always (native component conditions may still apply) |
| chat / conversations | followResponse | GOVCHAT_SETTINGS_ITEM_FOLLOW_RESPONSE_VISIBLE | true | Always (native component conditions may still apply) |
| chat / conversations | modularChat | GOVCHAT_SETTINGS_ITEM_MODULAR_CHAT_VISIBLE | false | Always (native component conditions may still apply) |
| chat / conversations | defaultTemporaryChat | GOVCHAT_SETTINGS_ITEM_DEFAULT_TEMPORARY_CHAT_VISIBLE | true | Always (native component conditions may still apply) |
| chat / conversations | forkSettings | GOVCHAT_SETTINGS_ITEM_FORK_SETTINGS_VISIBLE | true | Always (native component conditions may still apply) |
| chat / prompts | alwaysMakeProd | GOVCHAT_SETTINGS_ITEM_ALWAYS_MAKE_PROD_VISIBLE | true | ctx.hasPrompts |
| chat / prompts | autoSendPrompts | GOVCHAT_SETTINGS_ITEM_AUTO_SEND_PROMPTS_VISIBLE | true | ctx.hasPrompts |
| speech / stt | speechToText | GOVCHAT_SETTINGS_ITEM_SPEECH_TO_TEXT_VISIBLE | true | Always (native component conditions may still apply) |
| speech / stt | engineSTT | GOVCHAT_SETTINGS_ITEM_ENGINE_STT_VISIBLE | true | Always (native component conditions may still apply) |
| speech / stt | languageSTT | GOVCHAT_SETTINGS_ITEM_LANGUAGE_STT_VISIBLE | true | Always (native component conditions may still apply) |
| speech / stt | autoTranscribeAudio | GOVCHAT_SETTINGS_ITEM_AUTO_TRANSCRIBE_AUDIO_VISIBLE | true | Always (native component conditions may still apply) |
| speech / stt | decibelValue | GOVCHAT_SETTINGS_ITEM_DECIBEL_VALUE_VISIBLE | true | ctx.engineSTT === STTEndpoints.external |
| speech / stt | autoSendText | GOVCHAT_SETTINGS_ITEM_AUTO_SEND_TEXT_VISIBLE | true | Always (native component conditions may still apply) |
| speech / stt | speechInputPreset | GOVCHAT_SETTINGS_ITEM_SPEECH_INPUT_PRESET_VISIBLE | true | Always (native component conditions may still apply) |
| speech / stt | handsFreeConversation | GOVCHAT_SETTINGS_ITEM_HANDS_FREE_CONVERSATION_VISIBLE | true | Always (native component conditions may still apply) |
| speech / tts | textToSpeech | GOVCHAT_SETTINGS_ITEM_TEXT_TO_SPEECH_VISIBLE | true | Always (native component conditions may still apply) |
| speech / tts | engineTTS | GOVCHAT_SETTINGS_ITEM_ENGINE_TTS_VISIBLE | true | Always (native component conditions may still apply) |
| speech / tts | voice | GOVCHAT_SETTINGS_ITEM_VOICE_VISIBLE | true | Always (native component conditions may still apply) |
| speech / tts | automaticPlayback | GOVCHAT_SETTINGS_ITEM_AUTOMATIC_PLAYBACK_VISIBLE | true | Always (native component conditions may still apply) |
| speech / tts | cloudBrowserVoices | GOVCHAT_SETTINGS_ITEM_CLOUD_BROWSER_VOICES_VISIBLE | true | ctx.engineTTS === TTSEndpoints.browser |
| speech / tts | playbackRate | GOVCHAT_SETTINGS_ITEM_PLAYBACK_RATE_VISIBLE | true | ctx.engineTTS === TTSEndpoints.external |
| speech / tts | cacheTTS | GOVCHAT_SETTINGS_ITEM_CACHE_TTS_VISIBLE | true | ctx.engineTTS === TTSEndpoints.external |
| memories / memory | referenceSavedMemories | GOVCHAT_SETTINGS_ITEM_REFERENCE_SAVED_MEMORIES_VISIBLE | false | ctx.hasMemoryOptOut |
| memories / saved | savedMemories | GOVCHAT_SETTINGS_ITEM_SAVED_MEMORIES_VISIBLE | false | ctx.hasMemoryAccess |
| data / codeExecution | defaultStatefulWorkspace | GOVCHAT_SETTINGS_ITEM_DEFAULT_STATEFUL_WORKSPACE_VISIBLE | true | ctx.hasStatefulCodeSessions |
| data / codeExecution | codeEnvironments | GOVCHAT_SETTINGS_ITEM_CODE_ENVIRONMENTS_VISIBLE | false | ctx.hasStatefulCodeSessions |
| data / codeExecution | ownSecrets | GOVCHAT_SETTINGS_ITEM_OWN_SECRETS_VISIBLE | false | ctx.hasStatefulCodeSessions |
| data / data | importConversations | GOVCHAT_SETTINGS_ITEM_IMPORT_CONVERSATIONS_VISIBLE | true | Always (native component conditions may still apply) |
| data / data | sharedLinks | GOVCHAT_SETTINGS_ITEM_SHARED_LINKS_VISIBLE | true | Always (native component conditions may still apply) |
| data / data | manageFiles | GOVCHAT_SETTINGS_ITEM_MANAGE_FILES_VISIBLE | true | Always (native component conditions may still apply) |
| data / data | archivedChats | GOVCHAT_SETTINGS_ITEM_ARCHIVED_CHATS_VISIBLE | true | Always (native component conditions may still apply) |
| data / data | archiveAllChats | GOVCHAT_SETTINGS_ITEM_ARCHIVE_ALL_CHATS_VISIBLE | true | Always (native component conditions may still apply) |
| data / data | analyticsConsent | GOVCHAT_SETTINGS_ITEM_ANALYTICS_CONSENT_VISIBLE | true | ctx.analyticsConfigured |
| data / apiKeys | providerApiKeys | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_VISIBLE | true | ctx.hasUserProvidedEndpoints |
| data / apiKeys | agentApiKeys | GOVCHAT_SETTINGS_ITEM_AGENT_API_KEYS_VISIBLE | true | ctx.hasRemoteAgents |
| data / apiKeys | revokeKeys | GOVCHAT_SETTINGS_ITEM_REVOKE_KEYS_VISIBLE | false | Always (native component conditions may still apply) |
| integrations / integrations | integrations | GOVCHAT_SETTINGS_ITEM_INTEGRATIONS_VISIBLE | false | Always (native component conditions may still apply) |
| data / danger | deleteCache | GOVCHAT_SETTINGS_ITEM_DELETE_CACHE_VISIBLE | false | Always (native component conditions may still apply) |
| data / danger | clearChats | GOVCHAT_SETTINGS_ITEM_CLEAR_CHATS_VISIBLE | false | Always (native component conditions may still apply) |
| account / profile | avatar | GOVCHAT_SETTINGS_ITEM_AVATAR_VISIBLE | false | Always (native component conditions may still apply) |
| account / profile | displayName | GOVCHAT_SETTINGS_ITEM_DISPLAY_NAME_VISIBLE | false | ctx.allowNameChange |
| account / profile | changeEmail | GOVCHAT_SETTINGS_ITEM_CHANGE_EMAIL_VISIBLE | false | ctx.isLocalProvider && ctx.emailEnabled && ctx.allowEmailChange |
| account / security | twoFactor | GOVCHAT_SETTINGS_ITEM_TWO_FACTOR_VISIBLE | false | ctx.isTwoFactorPolicyProvider |
| account / security | backupCodes | GOVCHAT_SETTINGS_ITEM_BACKUP_CODES_VISIBLE | false | ctx.isTwoFactorPolicyProvider && ctx.twoFactorEnabled |
| account / security | passkeys | GOVCHAT_SETTINGS_ITEM_PASSKEYS_VISIBLE | false | ctx.passkeyLoginEnabled |
| account / billing | tokenCredits | GOVCHAT_SETTINGS_ITEM_TOKEN_CREDITS_VISIBLE | false | ctx.balanceEnabled |
| account / billing | autoRefill | GOVCHAT_SETTINGS_ITEM_AUTO_REFILL_VISIBLE | false | ctx.balanceEnabled |
| account / danger | deleteAccount | GOVCHAT_SETTINGS_ITEM_DELETE_ACCOUNT_VISIBLE | false | ctx.allowAccountDeletion |
| about / about | about | GOVCHAT_SETTINGS_ITEM_ABOUT_VISIBLE | true | ctx.aboutEnabled |

## Nested preference/form/detail targets

Options and repeated runtime records are not separate settings. Parent entries cover the entire native workflow; the following nested targets allow independent preferences/fields/presentations without introducing new value switches.

| Parent | Nested ID | Environment variable | Default |
| --- | --- | --- | --- |
| forkSettings | forkSettings.rememberDefaultFork | GOVCHAT_SETTINGS_ITEM_FORK_SETTINGS_REMEMBER_DEFAULT_FORK_VISIBLE | true |
| forkSettings | forkSettings.forkSetting | GOVCHAT_SETTINGS_ITEM_FORK_SETTINGS_FORK_SETTING_VISIBLE | true |
| forkSettings | forkSettings.splitAtTarget | GOVCHAT_SETTINGS_ITEM_FORK_SETTINGS_SPLIT_AT_TARGET_VISIBLE | true |
| autoSendText | autoSendText.enabled | GOVCHAT_SETTINGS_ITEM_AUTO_SEND_TEXT_ENABLED_VISIBLE | true |
| autoSendText | autoSendText.delay | GOVCHAT_SETTINGS_ITEM_AUTO_SEND_TEXT_DELAY_VISIBLE | true |
| decibelValue | decibelValue.slider | GOVCHAT_SETTINGS_ITEM_DECIBEL_VALUE_SLIDER_VISIBLE | true |
| decibelValue | decibelValue.input | GOVCHAT_SETTINGS_ITEM_DECIBEL_VALUE_INPUT_VISIBLE | true |
| playbackRate | playbackRate.slider | GOVCHAT_SETTINGS_ITEM_PLAYBACK_RATE_SLIDER_VISIBLE | true |
| playbackRate | playbackRate.input | GOVCHAT_SETTINGS_ITEM_PLAYBACK_RATE_INPUT_VISIBLE | true |
| autoSendText | autoSendText.delay.slider | GOVCHAT_SETTINGS_ITEM_AUTO_SEND_TEXT_DELAY_SLIDER_VISIBLE | true |
| autoSendText | autoSendText.delay.input | GOVCHAT_SETTINGS_ITEM_AUTO_SEND_TEXT_DELAY_INPUT_VISIBLE | true |
| about | about.version | GOVCHAT_SETTINGS_ITEM_ABOUT_VERSION_VISIBLE | true |
| about | about.commit | GOVCHAT_SETTINGS_ITEM_ABOUT_COMMIT_VISIBLE | true |
| about | about.branch | GOVCHAT_SETTINGS_ITEM_ABOUT_BRANCH_VISIBLE | true |
| about | about.buildDate | GOVCHAT_SETTINGS_ITEM_ABOUT_BUILD_DATE_VISIBLE | true |
| about | about.diagnosticsDescription | GOVCHAT_SETTINGS_ITEM_ABOUT_DIAGNOSTICS_DESCRIPTION_VISIBLE | true |
| about | about.copyDiagnostics | GOVCHAT_SETTINGS_ITEM_ABOUT_COPY_DIAGNOSTICS_VISIBLE | true |
| codeEnvironments | codeEnvironments.name | GOVCHAT_SETTINGS_ITEM_CODE_ENVIRONMENTS_NAME_VISIBLE | true |
| codeEnvironments | codeEnvironments.controlPlane | GOVCHAT_SETTINGS_ITEM_CODE_ENVIRONMENTS_CONTROL_PLANE_VISIBLE | true |
| codeEnvironments | codeEnvironments.workerShell | GOVCHAT_SETTINGS_ITEM_CODE_ENVIRONMENTS_WORKER_SHELL_VISIBLE | true |
| codeEnvironments | codeEnvironments.pair | GOVCHAT_SETTINGS_ITEM_CODE_ENVIRONMENTS_PAIR_VISIBLE | true |
| codeEnvironments | codeEnvironments.fileWrite | GOVCHAT_SETTINGS_ITEM_CODE_ENVIRONMENTS_FILE_WRITE_VISIBLE | true |
| codeEnvironments | codeEnvironments.commandExecution | GOVCHAT_SETTINGS_ITEM_CODE_ENVIRONMENTS_COMMAND_EXECUTION_VISIBLE | true |
| providerApiKeys | providerApiKeys.apiKey | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_API_KEY_VISIBLE | true |
| providerApiKeys | providerApiKeys.baseURL | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_BASE_URL_VISIBLE | true |
| providerApiKeys | providerApiKeys.bedrockBearerToken | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_BEDROCK_BEARER_TOKEN_VISIBLE | true |
| providerApiKeys | providerApiKeys.googleApiKey | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_GOOGLE_API_KEY_VISIBLE | true |
| providerApiKeys | providerApiKeys.googleServiceKey | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_GOOGLE_SERVICE_KEY_VISIBLE | true |
| providerApiKeys | providerApiKeys.azureApiKey | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_AZURE_API_KEY_VISIBLE | true |
| providerApiKeys | providerApiKeys.azureInstance | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_AZURE_INSTANCE_VISIBLE | true |
| providerApiKeys | providerApiKeys.azureDeployment | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_AZURE_DEPLOYMENT_VISIBLE | true |
| providerApiKeys | providerApiKeys.azureVersion | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_AZURE_VERSION_VISIBLE | true |
| providerApiKeys | providerApiKeys.bedrockAccessKeyId | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_BEDROCK_ACCESS_KEY_ID_VISIBLE | true |
| providerApiKeys | providerApiKeys.bedrockSecretAccessKey | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_BEDROCK_SECRET_ACCESS_KEY_VISIBLE | true |
| providerApiKeys | providerApiKeys.bedrockSessionToken | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_BEDROCK_SESSION_TOKEN_VISIBLE | true |
| providerApiKeys | providerApiKeys.otherKey | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_OTHER_KEY_VISIBLE | true |
| providerApiKeys | providerApiKeys.expiration | GOVCHAT_SETTINGS_ITEM_PROVIDER_API_KEYS_EXPIRATION_VISIBLE | true |
| agentApiKeys | agentApiKeys.name | GOVCHAT_SETTINGS_ITEM_AGENT_API_KEYS_NAME_VISIBLE | true |
| agentApiKeys | agentApiKeys.expiration | GOVCHAT_SETTINGS_ITEM_AGENT_API_KEYS_EXPIRATION_VISIBLE | true |
| agentApiKeys | agentApiKeys.adminRole | GOVCHAT_SETTINGS_ITEM_AGENT_API_KEYS_ADMIN_ROLE_VISIBLE | true |
| agentApiKeys | agentApiKeys.adminUse | GOVCHAT_SETTINGS_ITEM_AGENT_API_KEYS_ADMIN_USE_VISIBLE | true |
| agentApiKeys | agentApiKeys.adminCreate | GOVCHAT_SETTINGS_ITEM_AGENT_API_KEYS_ADMIN_CREATE_VISIBLE | true |
| autoRefill | autoRefill.lastRefill | GOVCHAT_SETTINGS_ITEM_AUTO_REFILL_LAST_REFILL_VISIBLE | true |
| autoRefill | autoRefill.amount | GOVCHAT_SETTINGS_ITEM_AUTO_REFILL_AMOUNT_VISIBLE | true |
| autoRefill | autoRefill.interval | GOVCHAT_SETTINGS_ITEM_AUTO_REFILL_INTERVAL_VISIBLE | true |
| autoRefill | autoRefill.nextRefill | GOVCHAT_SETTINGS_ITEM_AUTO_REFILL_NEXT_REFILL_VISIBLE | true |
| deleteAccount | deleteAccount.confirmEmail | GOVCHAT_SETTINGS_ITEM_DELETE_ACCOUNT_CONFIRM_EMAIL_VISIBLE | true |
| avatar | avatar.zoom | GOVCHAT_SETTINGS_ITEM_AVATAR_ZOOM_VISIBLE | true |
| avatar | avatar.rotate | GOVCHAT_SETTINGS_ITEM_AVATAR_ROTATE_VISIBLE | true |
| avatar | avatar.resetAdjustments | GOVCHAT_SETTINGS_ITEM_AVATAR_RESET_ADJUSTMENTS_VISIBLE | true |

## Retired compatibility switches

These explicitly reviewed switches remain strictly boolean-validated for existing deployment environments. They expose no native entry and do not alter the replacement preference.

| Retired ID | Environment variable | Default |
| --- | --- | --- |
| steerInterruptsByDefault | GOVCHAT_SETTINGS_ITEM_STEER_INTERRUPTS_BY_DEFAULT_VISIBLE | true |
| saveBadgesState | GOVCHAT_SETTINGS_ITEM_SAVE_BADGES_STATE_VISIBLE | true |
| usernameDisplay | GOVCHAT_SETTINGS_ITEM_USERNAME_DISPLAY_VISIBLE | true |
| advancedPrompts | GOVCHAT_SETTINGS_ITEM_ADVANCED_PROMPTS_VISIBLE | true |
| conversationMode | GOVCHAT_SETTINGS_ITEM_CONVERSATION_MODE_VISIBLE | true |
| langfuseConnection | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_VISIBLE | false |
| langfuseConnection.destination | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_DESTINATION_VISIBLE | true |
| langfuseConnection.publicKey | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_PUBLIC_KEY_VISIBLE | true |
| langfuseConnection.secretKey | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_SECRET_KEY_VISIBLE | true |
| langfuseConnection.enabled | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_ENABLED_VISIBLE | true |
| langfuseConnection.save | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_SAVE_VISIBLE | true |
| langfuseConnection.status | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_STATUS_VISIBLE | true |
| langfuseConnection.help | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_HELP_VISIBLE | true |
| langfuseConnection.editPublicKey | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_EDIT_PUBLIC_KEY_VISIBLE | true |
| langfuseConnection.editSecretKey | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_EDIT_SECRET_KEY_VISIBLE | true |
| langfuseConnection.retry | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_RETRY_VISIBLE | true |
| agentApiKeys.adminShare | GOVCHAT_SETTINGS_ITEM_AGENT_API_KEYS_ADMIN_SHARE_VISIBLE | true |
| agentApiKeys.adminSharePublic | GOVCHAT_SETTINGS_ITEM_AGENT_API_KEYS_ADMIN_SHARE_PUBLIC_VISIBLE | true |
| slackWorkspaces | GOVCHAT_SETTINGS_ITEM_SLACK_WORKSPACES_VISIBLE | false |
| channelLinks | GOVCHAT_SETTINGS_ITEM_CHANNEL_LINKS_VISIBLE | false |
| pullRequestAccount | GOVCHAT_SETTINGS_ITEM_PULL_REQUEST_ACCOUNT_VISIBLE | false |
| langfuseConnection.promptSync | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_PROMPT_SYNC_VISIBLE | false |
| langfuseConnection.syncPrompts | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_SYNC_PROMPTS_VISIBLE | false |
| langfuseConnection.openPrompts | GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_OPEN_PROMPTS_VISIBLE | false |

## Tabs and sections

| Kind | ID | Environment variable | Default |
| --- | --- | --- | --- |
| tab | general | GOVCHAT_SETTINGS_TAB_GENERAL_VISIBLE | true |
| tab | chat | GOVCHAT_SETTINGS_TAB_CHAT_VISIBLE | true |
| tab | speech | GOVCHAT_SETTINGS_TAB_SPEECH_VISIBLE | true |
| tab | integrations | GOVCHAT_SETTINGS_TAB_INTEGRATIONS_VISIBLE | true |
| tab | data | GOVCHAT_SETTINGS_TAB_DATA_VISIBLE | true |
| tab | memories | GOVCHAT_SETTINGS_TAB_MEMORIES_VISIBLE | true |
| tab | account | GOVCHAT_SETTINGS_TAB_ACCOUNT_VISIBLE | true |
| tab | about | GOVCHAT_SETTINGS_TAB_ABOUT_VISIBLE | true |
| section | general.appearance | GOVCHAT_SETTINGS_SECTION_GENERAL_APPEARANCE_VISIBLE | true |
| section | general.layout | GOVCHAT_SETTINGS_SECTION_GENERAL_LAYOUT_VISIBLE | true |
| section | general.notifications | GOVCHAT_SETTINGS_SECTION_GENERAL_NOTIFICATIONS_VISIBLE | true |
| section | general.accessibility | GOVCHAT_SETTINGS_SECTION_GENERAL_ACCESSIBILITY_VISIBLE | true |
| section | general.admin | GOVCHAT_SETTINGS_SECTION_GENERAL_ADMIN_VISIBLE | true |
| section | chat.sending | GOVCHAT_SETTINGS_SECTION_CHAT_SENDING_VISIBLE | true |
| section | chat.commands | GOVCHAT_SETTINGS_SECTION_CHAT_COMMANDS_VISIBLE | true |
| section | chat.messages | GOVCHAT_SETTINGS_SECTION_CHAT_MESSAGES_VISIBLE | true |
| section | chat.conversations | GOVCHAT_SETTINGS_SECTION_CHAT_CONVERSATIONS_VISIBLE | true |
| section | chat.prompts | GOVCHAT_SETTINGS_SECTION_CHAT_PROMPTS_VISIBLE | true |
| section | speech.stt | GOVCHAT_SETTINGS_SECTION_SPEECH_STT_VISIBLE | true |
| section | speech.tts | GOVCHAT_SETTINGS_SECTION_SPEECH_TTS_VISIBLE | true |
| section | memories.memory | GOVCHAT_SETTINGS_SECTION_MEMORIES_MEMORY_VISIBLE | true |
| section | memories.saved | GOVCHAT_SETTINGS_SECTION_MEMORIES_SAVED_VISIBLE | true |
| section | data.codeExecution | GOVCHAT_SETTINGS_SECTION_DATA_CODE_EXECUTION_VISIBLE | true |
| section | data.data | GOVCHAT_SETTINGS_SECTION_DATA_DATA_VISIBLE | true |
| section | data.apiKeys | GOVCHAT_SETTINGS_SECTION_DATA_API_KEYS_VISIBLE | true |
| section | integrations.integrations | GOVCHAT_SETTINGS_SECTION_INTEGRATIONS_INTEGRATIONS_VISIBLE | true |
| section | data.danger | GOVCHAT_SETTINGS_SECTION_DATA_DANGER_VISIBLE | true |
| section | account.profile | GOVCHAT_SETTINGS_SECTION_ACCOUNT_PROFILE_VISIBLE | true |
| section | account.security | GOVCHAT_SETTINGS_SECTION_ACCOUNT_SECURITY_VISIBLE | true |
| section | account.billing | GOVCHAT_SETTINGS_SECTION_ACCOUNT_BILLING_VISIBLE | true |
| section | account.danger | GOVCHAT_SETTINGS_SECTION_ACCOUNT_DANGER_VISIBLE | true |
| section | about.about | GOVCHAT_SETTINGS_SECTION_ABOUT_ABOUT_VISIBLE | true |

## Retired tabs and sections

Tabs and sections of an earlier release that v0.9.0 removed or moved. Their switches are still validated and change nothing: memory moved from the data tab to a tab of its own, and Langfuse and the account connections moved to the integrations tab.

| Kind | ID | Environment variable |
| --- | --- | --- |
| tab | langfuse | GOVCHAT_SETTINGS_TAB_LANGFUSE_VISIBLE |
| section | data.memory | GOVCHAT_SETTINGS_SECTION_DATA_MEMORY_VISIBLE |
| section | langfuse.langfuse | GOVCHAT_SETTINGS_SECTION_LANGFUSE_LANGFUSE_VISIBLE |
| section | account.connections | GOVCHAT_SETTINGS_SECTION_ACCOUNT_CONNECTIONS_VISIBLE |
