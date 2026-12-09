import { restore } from './restore.js';
export function encode(snapshot) { return JSON.stringify(restore(snapshot)); }
export function decode(text) { return restore(JSON.parse(text)); }
