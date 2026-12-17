import { Check, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { api, Collection } from "../api/client";

export default function CollectionsPage() {
  const [collections, setCollections] = useState<Collection[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");

  async function refresh() {
    setCollections(await api.collections());
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  async function save(id: string) {
    await api.renameCollection(id, name);
    setEditing(null);
    await refresh();
  }

  return (
    <>
      <div className="main-header">
        <h1>Filmreihen</h1>
      </div>
      <div className="content">
        <p className="hint" style={{ marginBottom: 20 }}>
          Reihen werden beim Scannen automatisch erkannt, sobald mindestens zwei Titel denselben Basisnamen teilen.
          Namen lassen sich hier jederzeit anpassen.
        </p>
        <div className="card">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Titel</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {collections.length === 0 && (
                <tr>
                  <td colSpan={3} style={{ color: "var(--text-dim)" }}>
                    Noch keine Reihe erkannt.
                  </td>
                </tr>
              )}
              {collections.map((c) =>
                editing === c.id ? (
                  <tr key={c.id}>
                    <td colSpan={2}>
                      <input value={name} onChange={(e) => setName(e.target.value)} style={{ width: "100%" }} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <button className="primary" onClick={() => save(c.id)}>
                          <Check size={13} />
                          <span>Speichern</span>
                        </button>
                        <button onClick={() => setEditing(null)}>Abbrechen</button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{c._count?.items ?? 0}</td>
                    <td>
                      <div className="row-actions">
                        <button
                          onClick={() => {
                            setEditing(c.id);
                            setName(c.name);
                          }}
                        >
                          <Pencil size={13} />
                          <span>Umbenennen</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
