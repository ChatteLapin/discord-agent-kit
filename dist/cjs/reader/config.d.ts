export interface GuildEntry {
    id: string;
    token: string | null;
}
export interface ChannelEntry {
    id: unknown;
    guild: string;
    purpose?: unknown;
    attachments?: boolean;
    [key: string]: unknown;
}
export interface Config {
    guilds: Map<string, GuildEntry>;
    channels: Map<string, ChannelEntry>;
    /** Optional path to the reader's usage rules, appended to the NOTE line. */
    rules?: string;
}
/** os.path.expanduser for "~" and "~/...". */
export declare function expandUser(p: string): string;
export declare function loadToken(path: string): string;
export declare function loadConfig(path: string): Config;
/** Alias -> [channelId, guildId, token file name]. Stops when the alias is not in the config. */
export declare function resolve(cfg: Config, alias: string): [string, string, string | null];
/** The token file `name` in the same directory as the base token file (base itself when no name). */
export declare function tokenPath(base: string, name: string | null): string;
