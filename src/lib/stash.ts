// Keeps the last image/GIF and the last video in IndexedDB, so switching pages
// doesn't make the user pick or download the file again. Best effort: in a
// private window or with storage blocked, nothing is saved and nothing restores.

type Key = 'image' | 'video';
const STORE = 'files';

function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>) {
	return new Promise<T>((resolve, reject) => {
		const open = indexedDB.open('resolution', 1);
		open.onupgradeneeded = () => open.result.createObjectStore(STORE);
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const req = op(db.transaction(STORE, mode).objectStore(STORE));
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => reject(req.error);
			db.close(); // closes once the transaction finishes
		};
	});
}

export async function stash(key: Key, file: File) {
	try {
		await run('readwrite', (s) => {
			if (key === 'image') s.delete('video'); // Recortar reopens the video first, and the most recent must win
			return s.put(file, key);
		});
	} catch (err) {
		console.warn('stash failed', err);
	}
}

export async function unstash(key: Key): Promise<File | null> {
	try {
		return ((await run('readonly', (s) => s.get(key))) as File | undefined) ?? null;
	} catch {
		return null;
	}
}
