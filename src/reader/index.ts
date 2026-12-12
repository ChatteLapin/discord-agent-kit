// Library API of the discord-read reader.

export { main, type MainOptions } from "./main.js";
export {
  API, ArgumentTypeError, CDN_HOSTS, DEFAULT_CONFIG_FILE, DEFAULT_LIMIT, DEFAULT_TOKEN_FILE, DISCORD_EPOCH_MS,
  EXIT_AUTH, EXIT_CONFIG, EXIT_HTTP, EXIT_OK, EXIT_USAGE, FORUM_TYPES, KEY, MAX_IMAGE_BYTES, MAX_IMAGES,
  MAX_LIMIT, MAX_TOTAL_CHARS, MIN_TOTAL_CHARS, MSG_MAX_CHARS, NOTE_BASE, PAGE_SIZE, PII, ReadError,
  THREAD_TYPES, TOTAL_MAX_CHARS, USER_AGENT,
} from "./constants.js";
export { type ChannelEntry, type Config, type GuildEntry, loadConfig, loadToken, resolve, tokenPath } from "./config.js";
export {
  apiGet, cdnUrl, type FetchLike, fetchGet, fetchImage, type HttpGet, type HttpRequest, type HttpResponse,
  isCdnUrl, retryAfter, type Sleep,
} from "./http.js";
export {
  checkGuild, checkThread, fetchMessages, fetchThreads, threadLast, type ThreadRecord, threadRecords,
} from "./fetch.js";
export {
  applyBudget, authorLabel, cleanText, componentTexts, displayName, type MessageRecord, messageText, oneLine,
  REDACTIONS, redact, replaceMarkup, toRecords,
} from "./text.js";
export { checkSaveDir, imageExt, realpath, saveImages, type Writer } from "./images.js";
export { renderJson, renderText, renderThreadsJson, renderThreadsText } from "./render.js";
export { parseSince, parseTs, snowflakeTime } from "./time.js";
