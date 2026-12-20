export const STORE_EXTENSION_ID: string;
export function isStoreVersion(value: unknown): boolean;
export function knownEvent(event: unknown): boolean;
export function allowedProperty(event: string, key: string, value: unknown): boolean;
