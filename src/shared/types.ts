/** A PDF in the project's library. */
export interface Paper {
  /** First 12 hex characters of the SHA-256 of the PDF bytes. */
  id: string
  /** File name inside the project's papers/ folder. */
  file: string
  citeKey: string
  title: string
  authors: string[]
  year: string
  /** One complete BibTeX entry whose key is citeKey. Empty when unidentified. */
  bibtex: string
  /** Only confirmed papers may be cited automatically or written to references.bib. */
  status: 'confirmed' | 'needs-confirmation' | 'unidentified'
  /** False for scans with no extractable text. */
  searchable: boolean
  pageCount: number
}

/** A searchable piece of a paper, always from a single page. */
export interface Passage {
  /** `${paperId}:${page}:${index}` */
  id: string
  paperId: string
  /** 1-based. */
  page: number
  text: string
}

/** Bibliographic details fetched from a public database, never from the AI. */
export interface BibCandidate {
  bibtex: string
  title: string
  authors: string[]
  year: string
  source: 'crossref' | 'arxiv'
  /** True when the title closely matches the PDF, so no confirmation is needed. */
  confident: boolean
}

export interface Project {
  /** Absolute folder path. */
  dir: string
  name: string
  tex: string
  papers: Paper[]
  /** Works in references.bib without a PDF. */
  references: Reference[]
  review: Review
}

/** Where a reference came from: an online database, a .bib file that was imported, or the user's Zotero. */
export interface Origin {
  from: 'web' | 'file' | 'zotero'
  /** Of the database or the file. */
  name: string
}

/** A work in references.bib without a PDF, so nothing can be checked against it. */
export interface Reference {
  key: string
  /** The first author and the year, as in its label. */
  name: string
  title: string
  authors: string[]
  year: string
  /** Its page online, or empty. */
  url: string
  /** Missing when it was not recorded, as for an entry that the user typed into the file. */
  origin?: Origin
}

/** Where in a PDF the support for a sentence was found. The quote is empty when only the title matched. */
export interface Source {
  paperId: string
  page: number
  quote: string
}

/** A work that was found online by its title. There is no PDF of it, so nothing can be checked against it. */
export interface Work {
  title: string
  authors: string[]
  year: string
  /** Empty when the database has none. */
  abstract: string
  doi: string
  arxivId: string
  url: string
  source: 'OpenAlex' | 'arXiv' | 'Crossref' | 'PubMed' | 'Semantic Scholar' | 'CORE'
}

/** A work in a list of search results. */
export interface FoundWork extends Work {
  /** How often other works cite it. 0 when the database does not say. */
  citedBy: number
}

/** The databases in which named works are looked up. */
export interface LookupSettings {
  openAlex: boolean
  arxiv: boolean
  crossref: boolean
  pubmed: boolean
  semanticScholar: boolean
  core: boolean
}

export interface LookupKeys {
  openAlex?: string
  pubmed?: string
  semanticScholar?: string
  core?: string
}

export interface LookupStatus {
  settings: LookupSettings
  /** The last four characters of each key. Empty without one. */
  keyEnds: Required<LookupKeys>
}

/** What the AI said about one sentence, after checking its claims against the PDFs. */
export interface Finding {
  /** Why a reader may not follow the sentence. Empty when it is clear. */
  unclear: string
  needsCitation: boolean
  /** Why it needs one. */
  reason: string
  /** Full title of a specific work the sentence names without citing it. Empty when there is none. */
  mentions: string
  /** Whether it goes on with the sentence before it, so that both have one source. */
  continues?: boolean
  /** Whether it should cite its source even when that was cited before. Missing in reviews from before the AI was asked. */
  again?: boolean
  support: 'strong' | 'partial' | 'opposite' | 'none'
  source?: Source
}

export interface SentenceToCheck {
  text: string
  /** Keys it already cites. Support is then looked for in those papers only. */
  cites: string[]
}

export type AdviceKind = 'structure' | 'claim' | 'missing' | 'logic' | 'repeated'

/** Advice on the draft as a whole. It never holds text for the draft. */
export interface Analysis {
  /** What a reader takes the draft to say. */
  understood: string
  points: { kind: AdviceKind; advice: string; /** Number of the sentence it is about, from 1. */ sentence: number }[]
}

/** Saved with the project, so that nothing is asked twice. Sentences are identified by their fingerprint. */
export interface Review {
  results: Record<string, Finding>
  /** `unclear|<fingerprint>`, `cite|<fingerprint>` or `work|<letters of a title>` */
  ignored: string[]
  /** Automatic citations the user has not looked at yet: `<fingerprint>|<cite key>` */
  unreviewed: string[]
  /** Works the draft names that were found online, by the letters of the title the AI gave. */
  works?: Record<string, Work>
  analysis?: {
    /** Only the text the user had selected was looked at. */
    selection: boolean
    understood: string
    /** `key` and `text` are the fingerprint and the words of the sentence it is about. */
    points: { kind: AdviceKind; advice: string; key: string; text: string }[]
  }
}

/** AI programs that may be on the user's computer, and use the user's own plan. */
export type AiProgram = 'claude' | 'codex' | 'opencode'
/** Where the AI comes from: a program, or a service that needs a key. `other` is any service with the same interface as OpenAI. */
export type AiService = 'openrouter' | 'deepseek' | 'nvidia' | 'moonshot' | 'zai' | 'openai' | 'ollama' | 'other' | AiProgram

export interface AiChoice {
  service: AiService
  /** Only for `other`. Empty for the rest. */
  address: string
  model: string
  /** As its service shows it. */
  modelName: string
  /** How much the model thinks, in the words of its service. Empty for the usual. */
  effort: string
  /** The same, for advice on the whole draft. */
  adviceEffort: string
  /** Asked when `model` is busy. Empty for none. Only for OpenRouter, like `noRetention`. */
  backup: string
  /** Only use services that promise not to keep what they are sent. */
  noRetention: boolean
}

export interface AiSettings extends AiChoice {
  /** Check sentences when the user pauses. */
  auto: boolean
  dailyLimit: number
}

export interface AiKey {
  service: AiService
  /** Only for `other`. */
  address: string
  /** Whether it was added in the app or is in the .env file. */
  from: 'app' | 'env'
  /** The last four characters. The window never gets the key itself. */
  end: string
}

export interface AiStatus {
  keys: AiKey[]
  /** The user has saved the settings, which say what is sent and who may keep it. Nothing is sent before. */
  isSetUp: boolean
  /** Set up, and with a key if it needs one. */
  isReady: boolean
  /** Suggestions when not set up. */
  settings: AiSettings
  /** Everything the user has saved before and can go back to, the present one included. One for each service. */
  choices: AiChoice[]
  usedToday: number
  /** Time in milliseconds. 0 when not paused. */
  pausedUntil: number
}

export interface AiProgramStatus {
  state: 'ready' | 'missing' | 'failed'
  /** What is wrong, or what the user should know although it works. */
  text: string
  models: AiModel[]
}

/** What OpenRouter says about the key. */
export interface AiAccount {
  /** Requests to free models in a day. */
  freeLimit: number
  freeUsed: number
}

export interface AiTest {
  /** The one that answered, which may be the backup. */
  model: string
  seconds: number
}

export interface AiModel {
  id: string
  name: string
  free: boolean
  /** Which service runs it, when the list has models of several. */
  provider?: string
  /** Dollars for about 1,000 checks. */
  cost: number
  /** Said instead of the price. */
  note?: string
  /** Offers a service that keeps nothing. */
  noRetention: boolean
  /** Can be held to a reply format. */
  structured: boolean
  reasoning: boolean
  /** Levels of thinking it can be set to, the least first. Missing when that is not known. */
  efforts?: string[]
  defaultEffort?: string
}

export interface RecentProject {
  dir: string
  name: string
}

export interface PdfFile {
  /** SHA-256 based id, see Paper.id. */
  id: string
  file: string
}

export interface AddedPdfs {
  added: PdfFile[]
  /** One message for each file that could not be copied. */
  failed: string[]
}

/** LaTeX for Overleaf, or a Word document with citations in one of Word's own styles. */
export type ExportFormat = 'overleaf' | 'ieee' | 'apa'

export interface ExportedDraft {
  /** The new folder or file. */
  path: string
  /** Things that could not be converted. */
  notes: string[]
}

export interface ImportedDraft {
  project: Project
  /** Things about the import the user should know. */
  notes: string[]
}

export interface UpdateStatus {
  /** The version that is running. */
  version: string
  state: 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'failed'
  /** The newer version, once one is found. */
  next?: string
  percent?: number
}

/** `off`: it runs, but lets no other programs in. `old`: other programs can only read in that version. */
export type ZoteroState = 'ready' | 'closed' | 'off' | 'old'

/** A folder in Zotero, which calls it a collection. */
export interface ZoteroCollection {
  key: string
  name: string
}

export interface ZoteroStatus {
  state: ZoteroState
  /** Whether the user has allowed the app to add things. */
  connected: boolean
  /** The folder of the project. */
  folder: ZoteroCollection | null
  /** The project had a folder, but it was deleted or belongs to the Zotero of another computer. */
  isLost: boolean
  /** A folder that has the name of the project, when the project has none yet. */
  sameName: ZoteroCollection | null
}

/** A reference that may be in Zotero already, so it was not added. */
export interface ZoteroDoubt {
  citeKey: string
  title: string
  /** What it may be. */
  items: { key: string; title: string; author: string; year: string; kind: string; isTrashed: boolean }[]
}

export interface ZoteroReport {
  /** How many references of the project are in Zotero now. */
  count: number
  doubts: ZoteroDoubt[]
  problems: string[]
}

/** An item in the project's folder in Zotero that the project does not have. */
export interface ZoteroOther {
  key: string
  title: string
  author: string
  year: string
}

export interface Brought {
  /** With BibTeX that holds nothing private. Null when the project had the work already. */
  reference: (Reference & { bibtex: string }) | null
  /** Its PDF, copied into the project but not read yet. */
  pdf: PdfFile | null
  /** Zotero knows a PDF, but it is not on this computer. */
  isPdfMissing: boolean
}

/** What the window can ask the main process to do. Exposed as window.api. */
export interface Api {
  recentProjects(): Promise<RecentProject[]>
  /** Asks for a parent folder. Null when the user cancels. */
  createProject(name: string): Promise<Project | null>
  /** Without a folder, asks the user to choose one. Null when cancelled. */
  openProject(dir?: string): Promise<Project | null>
  /**
   * Saves only if the file still holds one of the `known` texts (or `tex` itself).
   * False means another tab or program changed it, and nothing was written.
   */
  saveTex(dir: string, tex: string, known: string[]): Promise<boolean>
  /** Keeps a text in the project's backups. */
  keepCopy(dir: string, tex: string): Promise<void>
  /** Copies new PDFs into papers/: the dropped ones, or else those the user chooses. Already-added PDFs are skipped. */
  addPdfs(dir: string, dropped?: { name: string; bytes: Uint8Array }[]): Promise<AddedPdfs>
  readPdf(dir: string, file: string): Promise<Uint8Array>
  /** Copies a PNG, JPEG or PDF into figures/, under a name that LaTeX can use, and returns its path within the project. */
  addImage(dir: string, name: string, bytes: Uint8Array): Promise<string>
  /** Null when the project folder has no such image. */
  readImage(dir: string, file: string): Promise<Uint8Array | null>
  /** Looks the paper up online. Null when nothing was found. Fails when the databases could not be reached. */
  identify(firstPagesText: string, metadataTitle: string): Promise<BibCandidate | null>
  /** Looks a work up by its full title. Null when no database has it. Fails when one could not be reached. */
  findWork(title: string): Promise<Work | null>
  /** Finds works by any words, a DOI or an arXiv number, the best first. Fails when no database could be reached. */
  searchWorks(query: string): Promise<FoundWork[]>
  /** Adds the work to references.bib, unless it is there, and returns its key. */
  addWork(dir: string, work: Work): Promise<Reference>
  lookupStatus(): Promise<LookupStatus>
  /** Keeps keys that the databases accept. An empty one removes the key, and a missing one leaves it. */
  saveLookup(settings: LookupSettings, keys: LookupKeys): Promise<LookupStatus>
  /** About the project in `dir`, or only about Zotero. */
  zoteroStatus(dir?: string): Promise<ZoteroStatus>
  /** Zotero asks the user. Fails when they say no. */
  connectZotero(): Promise<void>
  /** Gives the project a folder in Zotero: the one with this key, or a new one. */
  linkZotero(dir: string, collection?: string): Promise<void>
  /** Leaves everything in Zotero as it is. */
  unlinkZotero(dir: string): Promise<void>
  /** Settles a doubt: `choice` is the key of the item that it is, `new` to add it, or `skip` to leave it out. */
  decideZotero(dir: string, citeKey: string, choice: string): Promise<void>
  /** What the project's folder in Zotero holds and the project does not. Empty when Zotero cannot be used. */
  zoteroOthers(dir: string): Promise<ZoteroOther[]>
  /** Adds one of them to references.bib, and copies its PDF. */
  bringFromZotero(dir: string, itemKey: string): Promise<Brought>
  /** Adds the references that are not in Zotero yet. Null when the project has no folder there or Zotero is closed. */
  syncZotero(dir: string): Promise<ZoteroReport | null>
  /** Adds or updates a paper, rewrites references.bib, and returns the paper with its final cite key. */
  savePaper(dir: string, paper: Paper, passages?: Passage[]): Promise<Paper>
  /** Removes the paper from the library and moves its PDF to the recycle bin. */
  removePaper(dir: string, paperId: string): Promise<void>
  /** Removes a work without a PDF from references.bib, which is backed up first. */
  removeReference(dir: string, key: string): Promise<void>
  /** The ids of the papers that are not prepared for search by meaning yet. */
  papersToIndex(dir: string): Promise<string[]>
  /** Prepares one paper for search by meaning. The first time, it downloads a 34 MB model. */
  indexPaper(dir: string, paperId: string): Promise<void>
  saveReview(dir: string, review: Review): Promise<void>
  aiStatus(): Promise<AiStatus>
  saveAiSettings(settings: AiSettings): Promise<AiStatus>
  /** Keeps a key unless the service refuses it. An empty one removes the key that was added in the app. */
  saveAiKey(service: AiService, address: string, key: string): Promise<AiStatus>
  /** Fails when OpenRouter does not accept the key. */
  aiAccount(): Promise<AiAccount>
  /** Sends a made-up sentence with these settings, which need not be saved. Uses one request. */
  testAi(settings: AiSettings): Promise<AiTest>
  /** What an AI service offers now. */
  aiModels(service: AiService, address: string): Promise<AiModel[]>
  /** Whether an AI program is installed and signed in, and what it offers. Looks `again`, or may answer from the last ten minutes. */
  aiProgram(program: AiProgram, again: boolean): Promise<AiProgramStatus>
  /**
   * Checks sentences of one paragraph with a single AI request. Returns one finding each, in order.
   * `automatic` checks are refused when the user has turned them off.
   */
  checkSentences(dir: string, paragraph: string, sentences: SentenceToCheck[], automatic: boolean): Promise<Finding[]>
  /** Advice on a draft of `count` numbered sentences, with a single AI request. */
  analyzeDraft(draft: string, count: number): Promise<Analysis>
  /** Replaces paper.tex with a chosen .tex file (backing up the old draft) and merges chosen .bib files. */
  importDraft(dir: string): Promise<ImportedDraft | null>
  /** Writes a copy of the draft to a chosen folder. Null when cancelled. */
  exportDraft(dir: string, format: ExportFormat): Promise<ExportedDraft | null>
}
