import { useMemo, useRef, useState } from "react";
import { uploadPersonalFile } from "../lib/personalLibrary";
import { getSession } from "../lib/auth";
import type { DeckId, LibraryItem } from "../types";
import { importFiles, loadLibrary, loadLibraryTrackToDeck, removeFromLibrary } from "../actions";
import { createFolder, deleteFolder, moveToFolder, playFolder } from "../folders";
import { toast, useStore } from "../store";
import { autoArrange, moveQueued, preloadNext, toggleQueued } from "../queue";
import { fmtDuration } from "../utils/format";
import { splitStems } from "../stems";
import { Btn, Cap, DECK_COLORS } from "./ui";

function Row({ item, loadedOn, position, inQueueView }: { item: LibraryItem; loadedOn: DeckId[]; position: number; inQueueView: boolean }) {
  const busy = item.status === "queued" || item.status === "analysing";
  const splitting = useStore((s) => s.split != null);
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-waveform-track", item.id);
        e.dataTransfer.effectAllowed = "copyMove";
      }}
      onDragOver={(e) => {
        if (inQueueView && e.dataTransfer.types.includes("application/x-waveform-track")) e.preventDefault();
      }}
      onDrop={(e) => {
        const from = e.dataTransfer.getData("application/x-waveform-track");
        if (inQueueView && from) moveQueued(from, item.id);
      }}
      className="group grid h-[30px] shrink-0 cursor-grab grid-cols-[minmax(0,1fr)_46px_62px_44px_134px] items-center gap-2 border-b border-line2 px-2 hover:bg-[#17171a] active:cursor-grabbing"
      title={inQueueView ? "Drag to reorder, or onto a deck to load" : "Drag onto a deck to load"}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="flex w-[10px] shrink-0 flex-col gap-[2px]">
          {loadedOn.length ? loadedOn.map((d) => <span key={d} className="h-[4px] w-[4px] rounded-full" style={{ background: DECK_COLORS[d] }} />) : <span className="h-[4px] w-[4px]" />}
        </div>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-[11.5px] font-medium text-[#e6e6ea]">
            {inQueueView && <span className="mono mr-1 text-amber">{position + 1}.</span>}
            {item.title}
          </div>
          <div className="truncate text-[9.5px] text-mute">
            {item.artist ?? item.fileName}
            {item.source === "common" && <span className="mono ml-1.5 text-[8px] text-amber">COMMON</span>}{item.source === "personal" && <span className="mono ml-1.5 text-[8px] text-[#7fb6ff]">CLOUD</span>}
          </div>
        </div>
      </div>
      <span className="mono text-right text-[10.5px] text-[#b8b8c0]">{fmtDuration(item.duration)}</span>
      {busy ? (
        <span className="mono col-span-2 text-center text-[9px] font-bold tracking-[0.1em] text-amber wf-pulse">
          {item.status === "queued" ? "QUEUED" : `ANALYSING ${Math.round(item.progress * 100)}%`}
        </span>
      ) : item.status === "error" ? (
        <span className="col-span-2 truncate text-[9.5px] text-[#ff7a64]" title={item.error}>
          {item.error ?? "Error"}
        </span>
      ) : (
        <>
          <span className="mono text-right text-[10.5px] text-white">
            {item.bpm ? `${item.bpmUncertain ? "~" : ""}${item.bpm.toFixed(1)}` : "—"}
          </span>
          <span className="mono text-right text-[10.5px] text-[#d6d6da]" title={item.keyName ?? ""}>
            {item.key ? `${item.keyUncertain ? "~" : ""}${item.key}` : "—"}
          </span>
        </>
      )}
      <div className="flex justify-end gap-1">
        <Btn className="h-[20px] w-[22px] !px-0" active={position >= 0} onClick={() => toggleQueued(item.id)} title={position >= 0 ? "Remove from Up Next" : "Add to Up Next"}>
          {position >= 0 ? "−" : "+"}
        </Btn>
        {([0, 1] as DeckId[]).map((d) => (
          <Btn key={d} className="h-[20px] w-[22px] !px-0" color={DECK_COLORS[d]} disabled={busy} onClick={() => void loadLibraryTrackToDeck(d, item.id)} title={`Load on deck ${d + 1}`} style={{ color: DECK_COLORS[d] }}>
            {d + 1}
          </Btn>
        ))}
        {item.source !== "common" && (
          <>
            <Btn className="h-[20px] w-[22px] !px-0" disabled={busy || splitting} onClick={() => void splitStems(item.id)} title="AI stem split – make a Vocals file and an Instrumental file from this song (runs in your browser)">
              ✂
            </Btn>
            <Btn className="h-[20px] w-[22px] !px-0 hover:!text-[#ff7a64]" onClick={() => void removeFromLibrary(item.id)} title="Remove from library">
              ✕
            </Btn>
          </>
        )}
      </div>
    </div>
  );
}

export function Library({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  const items = useStore((s) => s.library);
  const id0 = useStore((s) => s.decks[0].track?.id ?? null);
  const id1 = useStore((s) => s.decks[1].track?.id ?? null);
  const [q, setQ] = useState("");
  const [home, setHome] = useState(true);
  const [folderLayout, setFolderLayout] = useState<"grid" | "list">(() => localStorage.getItem("waveform.library.folderLayout") === "list" ? "list" : "grid");
  const changeFolderLayout = (next: "grid" | "list") => { setFolderLayout(next); localStorage.setItem("waveform.library.folderLayout", next); };
  const queue = useStore((s) => s.queue);
  const split = useStore((s) => s.split);
  const [view, setView] = useState<"all" | "queue">("all");
  const folders = useStore((s) => s.folders);
  const folderOf = useStore((s) => s.folderOf);
  const folder = useStore((s) => s.folder);
  const [naming, setNaming] = useState<string | null>(null);
  const openFolder = (name: string) => {
    useStore.setState({ folder: name });
    setView("all");
    setHome(false);
    setQ("");
  };
  const saveFolder = () => {
    createFolder(naming ?? "");
    setNaming(null);
  };
  const dropInto = (name: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes("application/x-waveform-track")) e.preventDefault();
    },
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData("application/x-waveform-track");
      if (id) moveToFolder([id], name);
    },
  });
  const [over, setOver] = useState(false);
  const cloudRef = useRef<HTMLInputElement>(null);
  const signedIn = !!getSession();
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = view === "all" ? items.filter((i) => !folder || folderOf[i.id] === folder) : queue.map((id) => items.find((i) => i.id === id)).filter((i): i is LibraryItem => !!i);
    if (!t) return list;
    return list.filter((i) => `${i.title} ${i.artist ?? ""} ${i.fileName} ${i.key ?? ""} ${i.keyName ?? ""} ${i.bpm ? Math.round(i.bpm) : ""}`.toLowerCase().includes(t));
  }, [items, q, queue, view, folder, folderOf]);

  return (
    <div
      className="panel relative flex min-h-0 min-w-0 flex-col overflow-hidden"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(false);
        importFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <input ref={fileRef} type="file" multiple accept="audio/*,.mp3,.wav,.flac,.ogg,.oga,.opus,.m4a,.aac" className="hidden" onChange={(e) => { importFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      <input ref={cloudRef} type="file" multiple accept="audio/*,.mp3,.wav,.flac,.ogg,.oga,.opus,.m4a,.aac" className="hidden" onChange={async (e) => {
        const files = Array.from(e.target.files ?? []); e.target.value = "";
        for (const file of files) { try { await uploadPersonalFile(file); } catch (error) { toast(error instanceof Error ? error.message : "Cloud upload failed.", "error"); } }
        await loadLibrary();
      }} />
      <input
        ref={dirRef}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          importFiles(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <div className="flex items-center gap-2 border-b border-line2 px-2.5 py-2">
        {home ? <Cap className="!text-[#d6d6da]">Library / Folders</Cap> : <>
          <Btn className="h-[22px] shrink-0" onClick={() => { setHome(true); useStore.setState({ folder: "" }); setView("all"); setQ(""); }}>← Home</Btn>
          <Cap className="!text-[#d6d6da]">{folder || "All tracks"}</Cap>
        </>}
        <span className="mono text-[10px] text-dim">{items.length} TRACKS</span>
        <div className="relative ml-1 min-w-0 flex-1">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search title, artist, key, BPM…"
            className="h-[24px] w-full rounded-[3px] border border-line bg-[#0c0c0e] px-2 text-[11px] text-white outline-none placeholder:text-dim focus:border-amber/60"
          />
        </div>
        {signedIn && <Btn className="h-[24px] shrink-0 whitespace-nowrap" onClick={() => cloudRef.current?.click()} title="Upload to your private cloud library">+ Cloud</Btn>}
        <Btn className="h-[24px] shrink-0 whitespace-nowrap" onClick={() => fileRef.current?.click()} title="Import audio files">
          + Import
        </Btn>
        <Btn className="h-[24px] shrink-0 whitespace-nowrap" onClick={() => dirRef.current?.click()} title="Import a whole folder">
          Folder
        </Btn>
        <Btn className="h-[24px] shrink-0 whitespace-nowrap" active={expanded} onClick={onToggle} title={expanded ? "Shrink the library" : "Expand the library up to the decks"}>
          {expanded ? "▼ Shrink" : "▲ Expand"}
        </Btn>
      </div>
      {home ? (
        <div className="flex shrink-0 items-center gap-1 border-b border-line2 px-2 py-1">
          <span className="cap mr-auto">YOUR COLLECTIONS</span>
          <Btn className="h-[20px]" active={folderLayout === "grid"} onClick={() => changeFolderLayout("grid")} title="Grid view">▦ Grid</Btn>
          <Btn className="h-[20px]" active={folderLayout === "list"} onClick={() => changeFolderLayout("list")} title="List view">☷ List</Btn>
          {naming === null ? <Btn className="h-[20px]" onClick={() => setNaming("")}>+ New folder</Btn> : <input autoFocus value={naming} placeholder="Folder name · Enter" onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") saveFolder(); if (e.key === "Escape") setNaming(null); }} onBlur={saveFolder} className="h-[20px] w-[145px] rounded-[3px] border border-line bg-[#0c0c0e] px-2 text-[11px] text-white outline-none" />}
        </div>
      ) : <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line2 px-2 py-1">
        <span {...dropInto("")}>
          <Btn className="h-[20px] whitespace-nowrap" active={!folder} onClick={() => openFolder("")} title="Show every song. Drop a song here to take it out of its folder">
            All genres
          </Btn>
        </span>
        {folders.map((f) => (
          <span key={f} {...dropInto(f)}>
            <Btn className="h-[20px] whitespace-nowrap" active={folder === f} onClick={() => openFolder(f)} title="Drop a song here to move it into this folder">
              {f}
            </Btn>
          </span>
        ))}
        {naming === null ? (
          <Btn className="h-[20px] whitespace-nowrap" onClick={() => setNaming("")}>
            + New folder
          </Btn>
        ) : (
          <input
            autoFocus
            value={naming}
            placeholder="Folder name, then Enter"
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") saveFolder();
              if (e.key === "Escape") setNaming(null);
            }}
            onBlur={saveFolder}
            className="h-[20px] w-[150px] shrink-0 rounded-[3px] border border-line bg-[#0c0c0e] px-2 text-[11px] text-white outline-none"
          />
        )}
        {folder && (
          <>
            <div className="flex-1" />
            <Btn className="h-[20px] whitespace-nowrap" color="#58d69b" active onClick={() => { playFolder(folder); setView("queue"); }} title="Replace Up Next with this folder's songs">
              ▶ Play folder
            </Btn>
            <Btn className="h-[20px] whitespace-nowrap" onClick={() => deleteFolder(folder)} title="Delete this folder (songs stay in the library)">
              Delete
            </Btn>
          </>
        )}
      </div>}
      {!home && <div className="flex shrink-0 items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-line2 px-2 py-1">
        <Btn className="h-[20px]" active={view === "all"} onClick={() => setView("all")}>
          All songs
        </Btn>
        <Btn className="h-[20px]" active={view === "queue"} onClick={() => setView("queue")}>
          Up next ({queue.length})
        </Btn>
        {split && (
          <span className="mono truncate text-[9px] text-amber" title={split.stage}>
            ✂ {split.stage} · {Math.round(split.progress * 100)}%
          </span>
        )}
        <div className="flex-1" />
        <Btn
          className="h-[20px]"
          onClick={() => {
            autoArrange();
            setView("queue");
          }}
          title="Order Up Next (or the whole library) from slowest to fastest"
        >
          Auto-arrange
        </Btn>
        <Btn className="h-[20px]" color="#58d69b" active={queue.length > 0} onClick={() => void preloadNext()} title="Load the next queued song onto the free deck">
          Pre-load next song
        </Btn>
      </div>}
      {!home && <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_46px_62px_44px_134px] gap-2 border-b border-line2 px-2 py-1">
        <span className="cap pl-[16px]">{view === "all" ? "Recently imported" : "Play order"}</span>
        <span className="cap text-right">Time</span>
        <span className="cap text-right">BPM</span>
        <span className="cap text-right">Key</span>
        <span />
      </div>
      </div>}
      {home ? (
        <div className={`min-h-0 flex-1 overflow-y-auto p-2 ${folderLayout === "grid" ? "grid grid-cols-2 content-start gap-2" : "flex flex-col gap-1"}`}>
          <button onClick={() => openFolder("")} {...dropInto("")} className={`group min-w-0 rounded-[5px] border border-line2 bg-[#151518] p-3 text-left transition hover:border-amber/50 hover:bg-[#19191d] ${folderLayout === "grid" ? "min-h-[88px]" : "flex items-center justify-between"}`}>
            <div className="flex items-center gap-2"><span className="text-[22px] text-amber">▤</span><div><div className="text-[11px] font-semibold text-[#ededf0]">All tracks</div><div className="mono mt-1 text-[9px] text-dim">{items.length} SONGS</div></div></div>
            <span className="mono text-[9px] text-dim">{folderLayout === "grid" ? "OPEN →" : "→"}</span>
          </button>
          {folders.map((name) => {
            const count = items.filter((item) => folderOf[item.id] === name).length;
            return <button key={name} onClick={() => openFolder(name)} {...dropInto(name)} className={`group min-w-0 rounded-[5px] border border-line2 bg-[#151518] p-3 text-left transition hover:border-amber/50 hover:bg-[#19191d] ${folderLayout === "grid" ? "min-h-[88px]" : "flex items-center justify-between"}`}>
              <div className="flex min-w-0 items-center gap-2"><span className="text-[22px] text-[#a7a7af]">▰</span><div className="min-w-0"><div className="truncate text-[11px] font-semibold text-[#ededf0]">{name}</div><div className="mono mt-1 text-[9px] text-dim">{count} SONGS</div></div></div>
              <span className="mono text-[9px] text-dim">{folderLayout === "grid" ? "OPEN →" : "→"}</span>
            </button>;
          })}
          {!folders.length && <div className="col-span-2 flex min-h-[110px] flex-col items-center justify-center rounded-[5px] border border-dashed border-line2 text-center"><div className="text-[11px] text-[#c9c9cf]">No folders yet</div><div className="mt-1 text-[9px] text-dim">Create a folder or import a directory to organise your music.</div></div>}
        </div>
      ) : <div className="min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
            <div className="text-[12px] font-semibold text-[#c9c9cf]">{view === "queue" && !queue.length ? "Nothing queued yet." : folder && !q ? "This folder is empty." : items.length ? "No tracks match your search." : "Your library is empty."}</div>
            <div className="text-[10.5px] text-dim">{view === "queue" && !queue.length ? "Press + on a song, or Auto-arrange to queue the whole library." : folder && !q ? "Drag songs onto the folder name, or import while it is open." : items.length ? "Try a different title, artist, key or BPM." : "Drop audio files here or use Import. Tracks are stored privately in this browser."}</div>
          </div>
        ) : (
          shown.map((it) => <Row key={it.id} inQueueView={view === "queue"} position={queue.indexOf(it.id)} item={it} loadedOn={([0, 1] as DeckId[]).filter((d) => (d === 0 ? id0 : id1) === it.id)} />)
        )}
      </div>}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[6px] border-2 border-dashed border-amber/70 bg-black/70 text-[12px] font-bold tracking-[0.18em] text-amber">
          DROP TO IMPORT INTO LIBRARY
        </div>
      )}
    </div>
  );
}