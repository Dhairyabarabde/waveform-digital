/** Genre folders. A track lives in at most one folder; the audio itself is not moved. */
import { autoArrange } from "./queue";
import { getState, toast, useStore } from "./store";

export function createFolder(raw: string) {
  const name = raw.trim().slice(0, 30);
  if (!name) return "";
  if (!getState().folders.includes(name)) useStore.setState((s) => ({ folders: [...s.folders, name] }));
  return name;
}

export function moveToFolder(ids: string[], name: string) {
  useStore.setState((s) => {
    const folderOf = { ...s.folderOf };
    for (const id of ids) {
      if (name) folderOf[id] = name;
      else delete folderOf[id];
    }
    return { folderOf };
  });
}

/** removes the folder only – its songs stay in the library */
export function deleteFolder(name: string) {
  const inside = Object.entries(getState().folderOf).filter(([, f]) => f === name).map(([id]) => id);
  moveToFolder(inside, "");
  useStore.setState((s) => ({ folders: s.folders.filter((f) => f !== name), folder: "" }));
}

/** switch the set to one folder: Up Next is replaced with its songs, arranged */
export function playFolder(name: string) {
  const s = getState();
  const ids = s.library.filter((i) => s.folderOf[i.id] === name && i.status === "ready").map((i) => i.id);
  if (!ids.length) return toast("This folder has no analysed songs yet.");
  useStore.setState({ queue: [] });
  autoArrange(ids);
}
