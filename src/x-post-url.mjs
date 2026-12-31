const hosts=new Set(['x.com','www.x.com','twitter.com','www.twitter.com']);
/** @param {string} raw @returns {string|undefined} */
export function xPostId(raw){
 try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port||!hosts.has(u.hostname))return;return u.pathname.match(/^\/(?:[A-Za-z0-9_]+|i\/web)\/status\/(\d+)(?:\/(?:video|photo)\/\d+)?\/?$/)?.[1];}catch{return;}
}
