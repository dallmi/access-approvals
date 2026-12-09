import { randomBytes } from 'node:crypto';

// 8 characters of [a-z0-9], like the browser's ids (the stamp flow and replay rely on ^[a-z0-9]+$).
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export const newId = () => Array.from(randomBytes(8), b => ALPHABET[b % 36]).join('');
