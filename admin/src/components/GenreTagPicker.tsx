import { Plus, X } from "lucide-react";
import { KeyboardEvent, useState } from "react";

export const SUGGESTED_GENRES = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "Horror",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Thriller",
  "Western",
];

function parseTags(raw: string): string[] {
  return raw
    .split(/[,;/]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function GenreTagPicker({
  value,
  onChange,
  placeholder = "Eigenes Tag hinzufügen…",
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState("");
  const active = parseTags(value);
  const activeLower = new Set(active.map((t) => t.toLowerCase()));

  function commit(nextTags: string[]) {
    onChange(nextTags.join(", "));
  }

  function toggleTag(tag: string) {
    if (activeLower.has(tag.toLowerCase())) {
      commit(active.filter((t) => t.toLowerCase() !== tag.toLowerCase()));
    } else {
      commit([...active, tag]);
    }
  }

  function addCustom() {
    const clean = draft.trim().replace(/[,;/]+/g, "");
    if (!clean) return;
    if (!activeLower.has(clean.toLowerCase())) {
      commit([...active, clean]);
    }
    setDraft("");
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addCustom();
    } else if (e.key === "Backspace" && !draft && active.length > 0) {
      commit(active.slice(0, -1));
    }
  }

  return (
    <div className="tag-picker">
      {active.length > 0 && (
        <div className="tag-active-bar">
          {active.map((tag) => (
            <button
              key={tag}
              type="button"
              className="tag-chip active"
              onClick={() => toggleTag(tag)}
              title="Entfernen"
            >
              <span>{tag}</span>
              <X size={12} />
            </button>
          ))}
        </div>
      )}

      <div className="tag-input-row">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
        />
        <button type="button" onClick={addCustom} disabled={!draft.trim()}>
          <Plus size={14} />
          <span>Tag</span>
        </button>
      </div>

      <div className="tag-chip-bar">
        {SUGGESTED_GENRES.filter((g) => !activeLower.has(g.toLowerCase())).map((g) => (
          <button
            key={g}
            type="button"
            className="tag-chip"
            onClick={() => toggleTag(g)}
          >
            <Plus size={11} />
            <span>{g}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
