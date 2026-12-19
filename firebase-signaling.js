import { firebaseConfig } from './firebase-config.js';

const sdk = 'https://www.gstatic.com/firebasejs/12.10.0';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const roomLifetime = 15 * 60 * 1000;
export const firebaseConfigured = ['apiKey', 'authDomain', 'databaseURL', 'projectId', 'appId']
  .every(key => typeof firebaseConfig[key] === 'string' && firebaseConfig[key].trim());
let session;

export function isRoomCode(input) {
  return /^[A-Z0-9]{5}$/.test(input);
}

function randomCode() {
  let code = '';
  while (code.length < 5) {
    const bytes = crypto.getRandomValues(new Uint8Array(5));
    for (const byte of bytes) {
      if (byte < 252) code += alphabet[byte % alphabet.length];
      if (code.length === 5) break;
    }
  }
  return code;
}

async function connect() {
  if (!firebaseConfigured) throw new Error('このサイトでは5文字コードの設定が完了していません。');
  if (!session) {
    session = (async () => {
      const [{ initializeApp }, auth, db] = await Promise.all([
        import(`${sdk}/firebase-app.js`),
        import(`${sdk}/firebase-auth.js`),
        import(`${sdk}/firebase-database.js`),
      ]);
      const app = initializeApp(firebaseConfig);
      const identity = auth.initializeAuth(app, { persistence: auth.inMemoryPersistence });
      const { user } = await auth.signInAnonymously(identity);
      return { uid: user.uid, database: db.getDatabase(app), db };
    })().catch(() => {
      session = null;
      throw new Error('参加サービスに接続できません。インターネット接続とFirebaseの設定を確認してください。');
    });
  }
  return session;
}

export async function createRoom() {
  const { uid, database, db } = await connect();
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = randomCode();
    const room = db.ref(database, `arenaRooms/${code}`);
    const member = id => db.child(room, `members/${id}`);
    try {
      await db.set(room, { host: uid, createdAt: db.serverTimestamp() });
    } catch (error) {
      if (error.code === 'PERMISSION_DENIED') continue;
      throw error;
    }
    const disconnect = db.onDisconnect(room);
    try {
      await disconnect.remove();
    } catch (error) {
      await db.remove(room).catch(() => {});
      throw error;
    }
    return {
      code,
      watchMembers: (onChange, onError) => db.onValue(db.child(room, 'members'), snapshot => {
        onChange(snapshot.val() || {});
      }, onError),
      offer: (id, sdp) => db.set(db.child(member(id), 'offer'), sdp),
      reject: id => db.set(db.child(member(id), 'rejected'), true),
      remove: id => db.remove(member(id)),
      close: async () => {
        await db.remove(room);
        await disconnect.cancel();
      },
    };
  }
  throw new Error('部屋を作成できません。Firebaseの設定を確認するか、時間をおいてお試しください。');
}

export async function requestJoin(code, name) {
  if (!isRoomCode(code)) throw new Error('参加コードを英数字5文字で入力してください。');
  const { uid, database, db } = await connect();
  const member = db.ref(database, `arenaRooms/${code}/members/${uid}`);
  try {
    await db.set(member, { name });
  } catch (error) {
    if (error.code === 'PERMISSION_DENIED') {
      throw new Error('部屋が見つからないか、参加受付が終了しました。ホストにコードを確認してください。');
    }
    throw error;
  }
  const disconnect = db.onDisconnect(member);
  try {
    await disconnect.remove();
  } catch (error) {
    await db.remove(member).catch(() => {});
    throw error;
  }
  return {
    id: uid,
    watch: (onChange, onError) => db.onValue(member, snapshot => onChange(snapshot.val()), onError),
    answer: sdp => db.set(db.child(member, 'answer'), sdp),
    close: async () => {
      await db.remove(member);
      await disconnect.cancel();
    },
  };
}
