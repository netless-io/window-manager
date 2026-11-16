export const DEFAULT_APP_SETUP_MAX_RETRIES = 3;
export const INITIAL_APP_SETUP_WAIT_MS = 10_000;

// Every retry doubles its timer. Derive the limit from the browser's signed
// 32-bit setTimeout range so a large count cannot wrap a wait to zero.
const MAX_APP_SETUP_RETRIES = Math.floor(Math.log2(0x7fffffff / INITIAL_APP_SETUP_WAIT_MS));

export function normalizeAppSetupMaxRetries(value: number | undefined): number {
    if (value === undefined) return DEFAULT_APP_SETUP_MAX_RETRIES;
    if (!Number.isInteger(value) || value < 0 || value > MAX_APP_SETUP_RETRIES) {
        throw new Error(
            `[WindowManager]: appSetupMaxRetries must be an integer from 0 to ${MAX_APP_SETUP_RETRIES}`
        );
    }
    return value;
}
