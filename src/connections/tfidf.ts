// TF-IDF over the vault's note text. No Obsidian imports → unit-testable.
//
// Two decisions carry this file:
//
// 1. Raw term frequencies are stored and idf is applied at query time. Storing finished weights
//    would mean one edited note invalidates every other note's vector, because idf depends on
//    the whole corpus. This way an edit touches only that note's postings.
// 2. There is an inverted index, so finding similar notes walks a few short postings lists
//    instead of scanning 2,700 documents.

export interface Similar {
  path: string;
  score: number;
}

interface Doc {
  path: string;
  termIds: Int32Array;
  tf: Float32Array;
  removed: boolean;
}

/** A term that appears in more than this fraction of the corpus carries almost no information. */
const MAX_DF_RATIO = 0.15;

export class TfIdfIndex {
  private readonly termIds = new Map<string, number>();
  private readonly termNames: string[] = [];
  private readonly docs: Doc[] = [];
  private readonly docByPath = new Map<string, number>();
  /** termId → [docId, tf, docId, tf, …] — flat pairs, kept compact rather than object-per-posting. */
  private readonly postings = new Map<number, number[]>();
  private readonly df: number[] = [];
  private liveDocs = 0;

  /** Bumped by every mutation so cached norms can be invalidated in one comparison. */
  private version = 0;
  private normVersion = -1;
  private norms: Float64Array = new Float64Array(0);

  get size(): number {
    return this.liveDocs;
  }

  has(path: string): boolean {
    const id = this.docByPath.get(path);
    return id !== undefined && !this.docs[id].removed;
  }

  private internTerm(term: string): number {
    let id = this.termIds.get(term);
    if (id === undefined) {
      id = this.termNames.length;
      this.termIds.set(term, id);
      this.termNames.push(term);
      this.df.push(0);
    }
    return id;
  }

  /**
   * Add or replace one note. `maxTerms` keeps only its strongest terms, which is what holds the
   * whole index to a few megabytes on a vault this size.
   */
  setDoc(path: string, terms: Map<string, number>, maxTerms: number): void {
    this.removeDoc(path);

    const kept = [...terms.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, maxTerms);
    const docId = this.docs.length;
    const termIds = new Int32Array(kept.length);
    const tf = new Float32Array(kept.length);

    kept.forEach(([term, count], i) => {
      const termId = this.internTerm(term);
      termIds[i] = termId;
      tf[i] = count;
      this.df[termId]++;
      const list = this.postings.get(termId);
      if (list) list.push(docId, count);
      else this.postings.set(termId, [docId, count]);
    });

    this.docs.push({ path, termIds, tf, removed: false });
    this.docByPath.set(path, docId);
    this.liveDocs++;
    this.version++;
  }

  removeDoc(path: string): void {
    const docId = this.docByPath.get(path);
    if (docId === undefined) return;
    const doc = this.docs[docId];
    if (doc.removed) return;

    for (const termId of doc.termIds) {
      this.df[termId]--;
      const list = this.postings.get(termId);
      if (!list) continue;
      for (let i = 0; i < list.length; i += 2) {
        if (list[i] !== docId) continue;
        list.splice(i, 2);
        break;
      }
      if (list.length === 0) this.postings.delete(termId);
    }

    doc.removed = true;
    this.docByPath.delete(path);
    this.liveDocs--;
    this.version++;
  }

  renameDoc(from: string, to: string): void {
    const docId = this.docByPath.get(from);
    if (docId === undefined) return;
    this.docs[docId].path = to;
    this.docByPath.delete(from);
    this.docByPath.set(to, docId);
    this.version++;
  }

  /**
   * Smoothed idf, and the smoothing is load-bearing rather than cosmetic. The textbook
   * `log(N / (1 + df))` hits exactly zero when a term is in all but one document and goes
   * negative beyond that — so on a small or narrow corpus the very terms two notes share are
   * the ones weighted out of existence. `log(1 + N / (1 + df))` stays positive everywhere
   * while still falling away as a term gets commoner.
   */
  private idf(termId: number): number {
    return Math.log(1 + this.liveDocs / (1 + this.df[termId]));
  }

  /** Terms so common they say nothing are skipped rather than merely down-weighted. */
  private tooCommon(termId: number): boolean {
    return this.df[termId] > Math.max(3, this.liveDocs * MAX_DF_RATIO);
  }

  private ensureNorms(): void {
    if (this.normVersion === this.version) return;
    this.norms = new Float64Array(this.docs.length);
    for (let d = 0; d < this.docs.length; d++) {
      const doc = this.docs[d];
      if (doc.removed) continue;
      let sum = 0;
      for (let i = 0; i < doc.termIds.length; i++) {
        const w = doc.tf[i] * this.idf(doc.termIds[i]);
        sum += w * w;
      }
      this.norms[d] = Math.sqrt(sum) || 1;
    }
    this.normVersion = this.version;
  }

  /** Cosine similarity of a weighted term bag against every doc that shares a term with it. */
  query(terms: Map<string, number>, limit: number, exclude?: Set<string>): Similar[] {
    if (this.liveDocs === 0) return [];
    this.ensureNorms();

    const scores = new Map<number, number>();
    let queryNorm = 0;

    for (const [term, count] of terms) {
      const termId = this.termIds.get(term);
      if (termId === undefined || this.tooCommon(termId)) continue;
      const weight = count * this.idf(termId);
      if (weight <= 0) continue;
      queryNorm += weight * weight;

      const list = this.postings.get(termId);
      if (!list) continue;
      for (let i = 0; i < list.length; i += 2) {
        const docId = list[i];
        const contribution = weight * (list[i + 1] * this.idf(termId));
        scores.set(docId, (scores.get(docId) ?? 0) + contribution);
      }
    }

    queryNorm = Math.sqrt(queryNorm) || 1;
    const out: Similar[] = [];
    for (const [docId, dot] of scores) {
      const doc = this.docs[docId];
      if (doc.removed) continue;
      if (exclude?.has(doc.path)) continue;
      out.push({ path: doc.path, score: dot / (queryNorm * this.norms[docId]) });
    }
    // Ties break on path so the order is stable between renders.
    out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return out.slice(0, limit);
  }

  /** Notes most like this one. The note itself is never in its own results. */
  similar(path: string, limit: number, exclude?: Set<string>): Similar[] {
    const docId = this.docByPath.get(path);
    if (docId === undefined) return [];
    const doc = this.docs[docId];
    const terms = new Map<string, number>();
    for (let i = 0; i < doc.termIds.length; i++) terms.set(this.termNames[doc.termIds[i]], doc.tf[i]);

    const skip = new Set(exclude ?? []);
    skip.add(path);
    return this.query(terms, limit, skip);
  }

  /** A note's most distinctive terms — what the suggestion reason chip quotes. */
  topTerms(path: string, limit: number): string[] {
    const docId = this.docByPath.get(path);
    if (docId === undefined) return [];
    const doc = this.docs[docId];
    const scored: [string, number][] = [];
    for (let i = 0; i < doc.termIds.length; i++) {
      const termId = doc.termIds[i];
      if (this.tooCommon(termId)) continue;
      scored.push([this.termNames[termId], doc.tf[i] * this.idf(termId)]);
    }
    return scored
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([t]) => t);
  }

  /** Terms two notes share, strongest first. */
  sharedTerms(a: string, b: string, limit: number): string[] {
    const other = new Set(this.topTerms(b, 40));
    return this.topTerms(a, 40)
      .filter((t) => other.has(t))
      .slice(0, limit);
  }

  /** Other forms of a word the notes use: "zoroastrian" for "zoroastrianism", "collapsed" for "collapse". */
  variants(term: string): string[] {
    if (term.length < 5) return [];
    const head = term.slice(0, 4);
    return this.termNames.filter((t, id) => {
      if (this.df[id] === 0 || t === term || t.length < 5 || !t.startsWith(head)) return false;
      const short = Math.min(t.length, term.length);
      let same = 4;
      while (same < short && t[same] === term[same]) same++;
      return same >= 5 && short - same <= 1 && same >= 0.7 * Math.max(t.length, term.length);
    });
  }

  /** Document frequency, used to pick the rarest word in a title. */
  documentFrequency(term: string): number {
    const id = this.termIds.get(term);
    return id === undefined ? 0 : this.df[id];
  }
}
