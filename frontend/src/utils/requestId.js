/** 32 random hex characters. (crypto.randomUUID needs HTTPS, which a till on the salon's network may not have.) */
export const newRequestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
