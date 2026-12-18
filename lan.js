// ICE host candidates keep the game connection on the local network.
const timeout = 8000;
export function newPeer() {
  if (!window.RTCPeerConnection) throw new Error('このブラウザーは端末間通信に対応していません。');
  return new RTCPeerConnection({ iceServers: [] });
}

export async function signal(peer, type) {
  const finished = new Promise(resolve => {
    const check = () => {
      if (peer.iceGatheringState === 'complete') end();
    };
    const end = () => {
      clearTimeout(timer);
      peer.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const timer = setTimeout(end, timeout);
    peer.addEventListener('icegatheringstatechange', check);
  });
  await peer.setLocalDescription(type === 'offer' ? await peer.createOffer() : await peer.createAnswer());
  await finished;
  const sdp = peer.localDescription.sdp;
  if (!sdp.includes(' typ host')) throw new Error('Wi-Fiの接続候補を取得できませんでした。');
  return { type, sdp };
}

export async function encode(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const buffer = new Uint8Array(await new Response(compressed).arrayBuffer());
  return btoa(String.fromCharCode(...buffer)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function decode(code, type) {
  if (!/^[A-Za-z0-9_-]{1,8000}$/.test(code)) throw new Error('コードの形式が正しくありません。');
  try {
    const bytes = Uint8Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 16000) {
        await reader.cancel();
        throw new Error();
      }
      chunks.push(value);
    }
    const data = JSON.parse(await new Blob(chunks).text());
    if (!/^[\da-f-]{36}$/.test(data.id) || data.description?.type !== type ||
        typeof data.description.sdp !== 'string' || !data.description.sdp.startsWith('v=0')) throw new Error();
    return data;
  } catch {
    throw new Error('コードを読み取れません。全文をコピーして貼り付けてください。');
  }
}

export function inviteCode(input) {
  const trimmed = input.trim();
  if (!trimmed.includes('#')) return trimmed;
  return new URLSearchParams(trimmed.slice(trimmed.indexOf('#') + 1)).get('join') || '';
}

export function send(channel, message) {
  if (channel?.readyState !== 'open') return false;
  try {
    channel.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

export function receive(channel, callback) {
  channel.addEventListener('message', event => {
    if (typeof event.data !== 'string' || event.data.length > 32000) return;
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data && typeof data === 'object') callback(data);
  });
}
