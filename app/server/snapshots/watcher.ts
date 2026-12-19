import { existsSync, type FSWatcher, watch } from "node:fs";

/** Watches folders, and calls back when something in one of them changed. It is a hint: some changes are never reported. */
export interface FolderWatcher {
  follow(folders: readonly string[]): void;
  close(): void;
}

/** The app's own folder, whose database changes all the time, and files that are only there for a moment. */
const IGNORED = /^app$|\.(?:lock|tmp)$/;

export function watchFolders(changed: () => void): FolderWatcher {
  const watchers = new Map<string, FSWatcher>();
  const leave = (folder: string) => {
    watchers.get(folder)?.close();
    watchers.delete(folder);
  };
  return {
    follow(folders) {
      for (const folder of watchers.keys()) if (!folders.includes(folder)) leave(folder);
      for (const folder of new Set(folders)) {
        if (watchers.has(folder) || !existsSync(folder)) continue;
        try {
          const watcher = watch(folder, { persistent: false }, (_event, name) => {
            // A folder that was removed goes on reporting without end on Windows.
            if (!existsSync(folder)) leave(folder);
            if (name === null || !IGNORED.test(name)) changed();
          });
          watcher.on("error", () => { leave(folder); });
          watchers.set(folder, watcher);
        } catch {
          // The regular check finds what this folder cannot report.
        }
      }
    },
    close() {
      for (const folder of watchers.keys()) leave(folder);
    },
  };
}
