import { Btn, Modal } from "./ui";

const GROUPS: { title: string; rows: [string, string][] }[] = [
  { title: "Choose pictures", rows: [["Click", "Select that picture only"], ["Ctrl + click", "Add or remove one"], ["Shift + click", "Select a range"], ["Ctrl + A", "Select all"], ["Esc", "Clear the selection"],
    ["Arrow keys", "Move to the next picture"], ["Shift + arrows", "Grow the selection"], ["Shift + ↓ / Shift + ↑ (Duplicates)", "Select the next group / unselect this group and go up"], ["Home / End", "First or last picture"], ["Space", "Add or remove the current picture"]] },
  { title: "Files", rows: [["Ctrl + C", "Copy"], ["Ctrl + X", "Cut"], ["Ctrl + V", "Paste into the open folder"], ["Delete", "Move to the Trash"], ["F2", "Rename"], ["Ctrl + Z", "Undo the last file action"], ["D (Duplicates)", "Mark the open group as done"], ["N (Duplicates)", "Put the selected pictures in No match"], ["C (Duplicates)", "Compare two pictures side by side"],
    ["Ctrl + Shift + N", "New folder"], ["F5", "Refresh"]] },
  { title: "Move around", rows: [["Enter or double-click", "Open the picture"], ["Backspace or Alt + ↑", "Up one folder"], ["Alt + ←  /  Alt + →", "Back and forward"], ["Ctrl + O", "Open a folder"], ["I", "Show or hide details"], ["Ctrl + B", "Show or hide the left panel"], ["? or F1", "This list"]] },
  { title: "Mouse", rows: [["Drag onto a folder", "Move there (hold Ctrl to copy)"], ["Right-click", "Menu with all of the above"], ["Drag a box (Duplicates)", "Select many pictures"], ["Double-click (Duplicates)", "Select that picture"]] },
];

/** Every shortcut in one place, like the Files app. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} width={720}>
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-x-8 gap-y-5 overflow-auto p-4 sm:grid-cols-2">
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h3 className="mb-2 text-[14px] font-semibold">{g.title}</h3>
            <dl className="space-y-1.5 text-[14px]">
              {g.rows.map(([k, a]) => <div key={k} className="flex items-baseline justify-between gap-4"><dt className="text-ink-dim">{a}</dt><dd className="shrink-0"><kbd>{k}</kbd></dd></div>)}
            </dl>
          </section>))}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-line p-3"><span className="text-[13px] text-ink-dim">Delete only sends pictures to the Trash. Nothing is erased, and Ctrl + Z brings them back.</span><Btn variant="primary" onClick={onClose}>Close</Btn></div>
    </Modal>
  );
}
