import { shootMessage } from './index.js';
export interface ShotMainOptions {
    stdin?: AsyncIterable<Buffer | string>;
    out?: (text: string) => void;
    err?: (text: string) => void;
    /** Takes the picture. For tests. */
    shoot?: typeof shootMessage;
    /** Stops the command: the browser and its files are removed. */
    signal?: AbortSignal;
}
/** Run the command and return its exit code. */
export declare function main(argv: string[], o?: ShotMainOptions): Promise<number>;
