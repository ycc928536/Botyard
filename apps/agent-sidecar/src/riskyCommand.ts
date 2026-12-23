/**
 * Which Bash commands to check with the user first, even in the modes that run Bash unasked.
 * This guards against mistakes; it is not a sandbox (`python -c` or a script's contents are not seen).
 */

/** In the order of the design's table: the first one that applies is reported. */
const REASONS = [
  "会删除文件",
  "会丢弃未提交的改动或历史",
  "会推送或发布到外部",
  "会以管理员权限运行",
  "会影响系统或其他程序",
  "会直接运行下载的脚本",
] as const;
const enum Risk { Delete, Discard, Publish, Admin, System, Download }

/** dynamic: has a variable or substitution. glob: has an unquoted wildcard. fetched: substitutes a download. */
type Word = { text: string; dynamic: boolean; glob: boolean; fetched?: boolean };
/** fetchedInput: stdin is redirected from a download. */
type Command = { words: Word[]; piped: boolean; inputs: string[]; fetchedInput?: boolean };

const MAX_DEPTH = 8;
const SHELLS = new Set(["sh", "bash", "zsh"]);
const KEYWORDS = new Set(["{", "}", "!", "if", "then", "elif", "else", "fi", "while", "until", "do", "done"]);

class Unparseable extends Error {}

/** Reads commands from `source` until `closer` (")" for a subshell); nested ones are added to `out` too. */
function scan(source: string, start: number, closer: string, out: Command[][], depth: number): number {
  if (depth > MAX_DEPTH) throw new Unparseable();
  let pipeline: Command[] = [];
  let command: Command = { words: [], piped: false, inputs: [] };
  let word: Word | undefined;
  let redirect: "file" | "input" | "herestring" | "heredoc" | undefined;
  let heredocs: Array<{ end: string; command: Command }> = [];
  let i = start;

  const current = () => word ??= { text: "", dynamic: false, glob: false };
  const endWord = () => {
    if (!word) return;
    if (redirect === "heredoc") heredocs.push({ end: word.text, command });
    else if (redirect === "herestring") command.inputs.push(word.text);
    else if (redirect === "input") command.fetchedInput ||= word.fetched;
    else if (!redirect) command.words.push(word);
    redirect = undefined;
    word = undefined;
  };
  const endCommand = (pipe = false) => {
    endWord();
    redirect = undefined;
    if (command.words.length) pipeline.push(command);
    command = { words: [], piped: pipe, inputs: [] };
  };
  const endPipeline = () => {
    endCommand();
    if (pipeline.length) out.push(pipeline);
    pipeline = [];
  };
  /** Runs a nested scan and notes on the word whether it downloads something. */
  const substitution = <T>(target: Word, read: () => T) => {
    const from = out.length;
    const result = read();
    target.fetched ||= out.slice(from).some(downloads);
    return result;
  };
  const nested = (from: number) => substitution(current(), () => scan(source, from, ")", out, depth + 1));
  /** `$…` at i; leaves i on its last character. */
  const dollar = () => {
    const target = current();
    target.dynamic = true;
    if (source.startsWith("$((", i)) {
      let open = 0;
      let end = i + 1;
      for (; end < source.length; end++) {
        if (source[end] === "(") open++;
        else if (source[end] === ")" && --open === 0) break;
      }
      if (end >= source.length) throw new Unparseable();
      i = end;
    } else if (source[i + 1] === "(") {
      i = nested(i + 2);
    } else {
      target.text += "$";
    }
  };
  const backtick = () => {
    current().dynamic = true;
    let end = i + 1;
    while (end < source.length && source[end] !== "`") end += source[end] === "\\" ? 2 : 1;
    if (end >= source.length) throw new Unparseable();
    substitution(current(), () => scan(source.slice(i + 1, end), 0, "", out, depth + 1));
    i = end;
  };

  for (; i < source.length; i++) {
    const char = source[i]!;
    const next = source[i + 1];
    if (char === closer) {
      endPipeline();
      return i;
    }
    if (char === "\\") {
      if (next !== "\n" && next !== undefined) current().text += next;
      i++;
    } else if (char === "'") {
      const end = source.indexOf("'", i + 1);
      if (end < 0) throw new Unparseable();
      current().text += source.slice(i + 1, end);
      i = end;
    } else if (char === "\"") {
      current();
      for (i++; i < source.length && source[i] !== "\""; i++) {
        if (source[i] === "\\" && "$`\"\\\n".includes(source[i + 1] ?? "")) {
          i++;
          if (source[i] !== "\n") current().text += source[i];
        } else if (source[i] === "$") dollar();
        else if (source[i] === "`") backtick();
        else current().text += source[i];
      }
      if (i >= source.length) throw new Unparseable();
    } else if (char === "$") {
      dollar();
    } else if (char === "`") {
      backtick();
    } else if (char === "#" && !word) {
      while (i + 1 < source.length && source[i + 1] !== "\n") i++;
    } else if (char === " " || char === "\t") {
      endWord();
    } else if (char === "\n") {
      endWord();
      // Here-document bodies start on the next line; they are input, not commands.
      for (const heredoc of heredocs) {
        const body: string[] = [];
        while (i + 1 < source.length) {
          const newline = source.indexOf("\n", i + 1);
          const line = source.slice(i + 1, newline < 0 ? source.length : newline);
          i = newline < 0 ? source.length - 1 : newline;
          if (line.replace(/^\t+/, "") === heredoc.end) break;
          body.push(line);
        }
        heredoc.command.inputs.push(body.join("\n"));
      }
      heredocs = [];
      endPipeline();
    } else if (char === ";") {
      endPipeline();
    } else if (char === "&" && next === ">") {
      endWord();
      redirect = "file";
      i += source[i + 2] === ">" ? 2 : 1;
    } else if (char === "&") {
      endPipeline();
      if (next === "&") i++;
    } else if (char === "|") {
      if (next === "|") {
        endPipeline();
        i++;
      } else {
        endCommand(true);
        if (next === "&") i++;
      }
    } else if ((char === "<" || char === ">") && next === "(") {
      current().dynamic = true;
      i = nested(i + 2);
    } else if (char === "<" || char === ">") {
      // A file descriptor number in front belongs to the redirection.
      if (word && /^\d+$/.test(word.text)) word = undefined;
      endWord();
      if (source.startsWith("<<<", i)) {
        redirect = "herestring";
        i += 2;
      } else if (source.startsWith("<<", i)) {
        redirect = "heredoc";
        i += source[i + 2] === "-" ? 2 : 1;
      } else {
        redirect = char === "<" ? "input" : "file";
        if (next === ">" || next === "&" || next === "|") i++;
      }
    } else if (char === "(") {
      endCommand(command.piped);
      i = nested(i + 1);
    } else if (char === ")") {
      // `case` patterns are the only unmatched ")" in valid shell.
      endPipeline();
    } else {
      if ("*?[{".includes(char)) current().glob = true;
      current().text += char;
    }
  }
  if (closer) throw new Unparseable();
  endPipeline();
  return i;
}

const baseName = (word: Word) => word.text.slice(word.text.lastIndexOf("/") + 1);

/** Options of the wrappers that take the next word as their value. */
const WRAPPERS: Record<string, string[]> = {
  env: ["-u", "-C", "-S"], command: [], nohup: [], time: ["-o", "-f"], exec: ["-a"],
  timeout: ["-k", "-s", "--kill-after", "--signal"], gtimeout: ["-k", "-s", "--kill-after", "--signal"],
  nice: ["-n", "--adjustment"], stdbuf: ["-i", "-o", "-e"], coproc: [],
  xargs: ["-I", "-J", "-n", "-P", "-d", "-E", "-L", "-R", "-S", "-s", "-a"],
  sudo: ["-u", "-g", "-h", "-p", "-C", "-U", "-r", "-t"], doas: ["-u", "-C"],
};

/** The program a command really runs, past assignments and wrappers. */
function unwrap(words: Word[], risks: Set<Risk>) {
  let rest = words;
  let fromInput = false;
  for (;;) {
    while (rest.length && (KEYWORDS.has(rest[0]!.text) || /^[A-Za-z_]\w*\+?=/.test(rest[0]!.text))) rest = rest.slice(1);
    if (!rest.length) return { name: "", args: [], fromInput };
    if (rest[0]!.text === "function") {
      rest = rest.slice(2);
      continue;
    }
    const name = baseName(rest[0]!);
    if (!Object.hasOwn(WRAPPERS, name)) return { name, args: rest.slice(1), fromInput };
    if (name === "sudo" || name === "doas") risks.add(Risk.Admin);
    if (name === "xargs") fromInput = true;
    let at = 1;
    while (at < rest.length && rest[at]!.text.startsWith("-")) {
      const option = rest[at]!.text;
      // `command -v rm` only looks the name up.
      if (name === "command" && /^-[pvV]*[vV]/.test(option)) return { name: "", args: [], fromInput };
      at += WRAPPERS[name]!.includes(option) ? 2 : 1;
    }
    // timeout's first plain word is the duration.
    rest = rest.slice(name.endsWith("timeout") ? at + 1 : at);
  }
}

function downloads(pipeline: Command[]) {
  return pipeline.some(command => ["curl", "wget"].includes(unwrap(command.words, new Set()).name));
}

/** A concrete file under a temporary folder. */
function isScratch({ text, dynamic, glob }: Word) {
  return !dynamic && !glob && !text.split("/").includes("..") &&
    /^\/(tmp|private\/tmp|private\/var\/folders)\/+[^/]/.test(text);
}

const has = (args: Word[], ...flags: string[]) => args.some(word => flags.includes(word.text));
/** A letter inside a bundle of short flags, as in `-fdn`. */
const short = (args: Word[], letter: string) => args.some(word => /^-[A-Za-z]+$/.test(word.text) && word.text.includes(letter));

/** The words left once options, and the values of the listed ones, are skipped. */
function positional(args: Word[], valued: string[]) {
  const found: string[] = [];
  for (let at = 0; at < args.length; at++) {
    const text = args[at]!.text;
    if (text.startsWith("-")) at += valued.includes(text) ? 1 : 0;
    else found.push(text);
  }
  return found;
}

function checkGit(args: Word[], risks: Set<Risk>) {
  let at = 0;
  while (at < args.length && args[at]!.text.startsWith("-")) {
    at += ["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(args[at]!.text) ? 2 : 1;
  }
  const sub = args[at]?.text;
  const rest = args.slice(at + 1);
  const first = rest.find(word => !word.text.startsWith("-"))?.text;
  const forced = has(rest, "--force") || short(rest, "f");
  if (sub === "rm" && !has(rest, "--cached")) risks.add(Risk.Delete);
  if ((sub === "reset" && has(rest, "--hard")) ||
      (sub === "clean" && !has(rest, "--dry-run") && !short(rest, "n")) ||
      (sub === "restore" && !((has(rest, "--staged") || short(rest, "S")) && !has(rest, "--worktree") && !short(rest, "W"))) ||
      (sub === "checkout" && (forced || has(rest, "--", "."))) ||
      (sub === "switch" && (forced || has(rest, "--discard-changes"))) ||
      (sub === "stash" && (first === "drop" || first === "clear")) ||
      (sub === "branch" && (short(rest, "D") || (has(rest, "-d", "--delete") && forced))) ||
      (sub === "reflog" && first === "expire") ||
      sub === "filter-branch") risks.add(Risk.Discard);
  if (sub === "push" && !has(rest, "--dry-run") && !short(rest, "n")) risks.add(Risk.Publish);
}

function check(command: Command, pipeline: Command[], risks: Set<Risk>, depth: number) {
  const { name, args, fromInput } = unwrap(command.words, risks);
  const texts = args.map(word => word.text);
  const [first, second] = positional(args, ["--filter", "-F", "-C", "--dir", "--prefix", "--registry", "--workspace", "-w", "-R", "--repo"]);

  if (["rm", "rmdir", "unlink", "shred"].includes(name)) {
    const end = texts.indexOf("--");
    const targets = args.filter((word, at) => (end >= 0 && at > end) || (at !== end && !word.text.startsWith("-")));
    if (name === "shred" || fromInput || !targets.length || !targets.every(isScratch)) risks.add(Risk.Delete);
  }
  if (name === "find") {
    if (texts.includes("-delete")) risks.add(Risk.Delete);
    for (let at = 0; at < args.length; at++) {
      if (texts[at] !== "-exec" && texts[at] !== "-execdir") continue;
      const end = texts.findIndex((text, index) => index > at && (text === ";" || text === "+"));
      const words = args.slice(at + 1, end < 0 ? undefined : end);
      if (["rm", "rmdir", "unlink", "shred"].includes(unwrap(words, risks).name)) risks.add(Risk.Delete);
      // It may be a shell with a command of its own.
      const run: Command = { words, piped: false, inputs: [] };
      check(run, [run], risks, depth);
    }
  }
  if (name === "git") checkGit(args, risks);
  if ((["npm", "pnpm", "cargo"].includes(name) && first === "publish") ||
      (name === "yarn" && (first === "publish" || (first === "npm" && second === "publish"))) ||
      (name === "docker" && (first === "push" || (first === "image" && second === "push"))) ||
      (name === "gh" && ((first === "release" && second === "create") || (first === "pr" && (second === "create" || second === "merge"))))) {
    risks.add(Risk.Publish);
  }
  if (["killall", "pkill", "shutdown", "reboot"].includes(name) || name.startsWith("mkfs") ||
      (name === "dd" && texts.some(text => text.startsWith("of="))) ||
      (name === "diskutil" && /^(erase|partitiondisk$)/i.test(first ?? ""))) risks.add(Risk.System);

  const shell = SHELLS.has(name);
  const interpreter = shell || /^(python[\d.]*|node)$/.test(name);
  if (interpreter && command.piped && downloads(pipeline.slice(0, pipeline.indexOf(command)))) risks.add(Risk.Download);
  // Or the download is substituted where the code to run goes; as a later argument it is only data.
  const codeFlag = shell ? texts.findIndex(text => /^-[A-Za-z]*c[A-Za-z]*$/.test(text)) : -1;
  const code = codeFlag >= 0 ? args[codeFlag + 1] : args.find(word => !word.text.startsWith("-"));
  if ((interpreter && (code?.fetched || command.fetchedInput)) || (name === "eval" && args.some(word => word.fetched)) ||
      ((name === "source" || name === ".") && args[0]?.fetched)) risks.add(Risk.Download);

  // Text that a shell will run: -c, eval, and whatever is fed to a shell on stdin.
  const scripts: string[] = [];
  if (name === "eval") scripts.push(texts.join(" "));
  if (codeFlag >= 0 && texts[codeFlag + 1] !== undefined) scripts.push(texts[codeFlag + 1]!);
  if (pipeline.some(item => SHELLS.has(unwrap(item.words, new Set()).name))) scripts.push(...command.inputs);
  for (const script of scripts) collect(script, risks, depth + 1);
}

function collect(source: string, risks: Set<Risk>, depth: number) {
  const pipelines: Command[][] = [];
  scan(source, 0, "", pipelines, depth);
  for (const pipeline of pipelines) for (const command of pipeline) check(command, pipeline, risks, depth);
}

/** For text the scanner cannot follow: any risky name in it is enough to ask. */
const NAMED: Array<[Risk, RegExp]> = [
  [Risk.Delete, /\b(rm|rmdir|unlink|shred)\b|\bfind\b[\s\S]*-delete/],
  [Risk.Discard, /\bgit\b[\s\S]*\b(reset|clean|restore|checkout|switch|stash|branch|reflog|filter-branch)\b/],
  [Risk.Publish, /\b(git|docker)\b[\s\S]*\bpush\b|\b(npm|pnpm|yarn|cargo)\b[\s\S]*\bpublish\b|\bgh\b[\s\S]*\b(release|pr)\b/],
  [Risk.Admin, /\b(sudo|doas)\b/],
  [Risk.System, /\b(killall|pkill|shutdown|reboot|dd|diskutil)\b|\bmkfs/],
  [Risk.Download, /\b(curl|wget)\b[\s\S]*\|[\s\S]*(sh|bash|zsh|python|node)\b/],
];

export function riskyCommand(command: string): string | undefined {
  const risks = new Set<Risk>();
  try {
    collect(command, risks, 0);
  } catch (error) {
    if (!(error instanceof Unparseable)) throw error;
    const named = NAMED.find(([, pattern]) => pattern.test(command));
    if (named) risks.add(named[0]);
  }
  return risks.size ? REASONS[Math.min(...risks)] : undefined;
}
