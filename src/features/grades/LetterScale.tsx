import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { fullPercent } from "../../api/grades";
import { organizer, type Letter } from "../../api/organizer";
import { errorMessage } from "../../api/registry";

const scaleNumber = new Intl.NumberFormat("fr-CA", { maximumFractionDigits: 2 });

function formatRange(min: number, max: number) {
  const lower = scaleNumber.format(min / 100);
  return min === max ? lower : `${scaleNumber.format(max / 100)} – ${lower}`;
}

export const letterFor = (letters: Letter[], earned: number) =>
  letters.find(({ threshold }) => earned >= threshold * 10000)?.label;

export function useLetterScale(course: string) {
  return useQuery({ queryKey: ["course-letters", course], queryFn: () => organizer.letters(course),
    networkMode: "always", retry: false });
}

function parse(text: string): Letter[] {
  return text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = /^([^=]+)\s*=\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%?$/.exec(line);
    if (!match) throw new Error("Écris un seuil par ligne, par exemple B = 80.");
    const threshold = Math.round(Number(match[2].replace(",", ".")) * 100);
    if (threshold > 10000) throw new Error("Les seuils doivent être compris entre 0 et 100 %.");
    return { label: match[1].trim(), threshold };
  });
}

export function LetterScale({ course, letters }: { course: string; letters: Letter[] }) {
  const cache = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <section className="item-history letter-scale" aria-labelledby="letter-scale-title">
    <div className="hub-heading">
      <h2 id="letter-scale-title">Barème du cours</h2>
      {!editing && <button type="button" className="button" onClick={() => {
        setValue(letters.map((entry) => `${entry.label} = ${entry.threshold / 100}`).join("\n"));
        setError(""); setEditing(true);
      }}>{letters.length ? "Modifier le barème" : "Définir un barème"}</button>}
    </div>
    {letters.length > 0 && <div className="letter-scale-scroll" role="region" aria-label="Plages de résultats en pourcentage" tabIndex={0}>
      <table className="letter-scale-table" style={{ minWidth: `${letters.length * 84}px` }}>
        <thead>
          <tr>{letters.map(({ label }) => <th scope="col" key={label}>{label}</th>)}</tr>
        </thead>
        <tbody>
          <tr>{letters.map(({ label, threshold }, index) => {
            const max = index === 0 ? fullPercent : letters[index - 1].threshold - 1;
            return <td key={label}>{formatRange(threshold, max)}</td>;
          })}</tr>
        </tbody>
      </table>
    </div>}
    {editing && <form onSubmit={async (event) => {
      event.preventDefault();
      setError("");
      let thresholds: Letter[];
      try { thresholds = parse(value); } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Barème invalide.");
        return;
      }
      setBusy(true);
      try {
        await organizer.saveLetters(course, thresholds);
        await Promise.all([
          cache.invalidateQueries({ queryKey: ["course-letters", course] }),
          cache.invalidateQueries({ queryKey: ["session-report"] }),
        ]);
        setEditing(false);
      } catch (failure) { setError(errorMessage(failure)); } finally { setBusy(false); }
    }}>
      <label className="project-field">Un seuil par ligne
        <textarea rows={5} maxLength={650} placeholder={"A = 90\nB = 80\nC = 70"} value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="hub-actions report-export">
        <button type="button" className="button" disabled={busy} onClick={() => setEditing(false)}>Annuler</button>
        <button type="submit" className="button button-primary" disabled={busy}>Enregistrer</button>
      </div>
    </form>}
  </section>;
}
