// The phone app without a screen: its own code on a real SQLite file, with the
// database that initDb() makes. Only native parts and the network are replaced.
// Other selftests make a few small tables themselves, so they cannot see what
// the real tables, triggers and migrations do to each other.
//
// Load this before any app file. One process is one start of the app, so start
// a new process to "close and open" the phone.
import { transformSync } from "esbuild";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import Database from "better-sqlite3";

const APP = path.resolve(__dirname, "../..");
const globals = globalThis as any;
globals.__DEV__ = false;

/** Answers a request. Returns undefined when the phone has no internet. */
type Server = (method: string, path: string, request: RequestInit) => unknown | Promise<unknown>;
export const phone = { dir: "", server: (() => undefined) as Server };
/** Every error from the database. The app often shows only a plain word. */
export const databaseErrors: string[] = [];
/** The app's open database, for looking inside. */
export let database: Database.Database;

globals.fetch = async (input: unknown, init: RequestInit = {}) => {
  const body = await phone.server(init.method ?? "GET", new URL(String(input)).pathname, init);
  if (body === undefined) throw new TypeError("Network request failed");
  if (body instanceof Response) return body;
  return Response.json(body);
};

const tick = () => new Promise<void>((done) => setImmediate(done));
const bound = (value: unknown) => {
  if (value === undefined) throw new Error("undefined bound to SQLite");
  return typeof value === "boolean" ? Number(value) : value;
};
const values = (args: any[]) => {
  const [first] = args;
  // Named values: expo-sqlite wants {$vault: …}, better-sqlite3 the name alone.
  if (args.length === 1 && first && Object.getPrototypeOf(first) === Object.prototype)
    return [
      Object.fromEntries(
        Object.entries(first).map(([name, value]) => [name.replace(/^[$:@]/, ""), bound(value)]),
      ),
    ];
  return (args.length === 1 && Array.isArray(first) ? first : args).map(bound);
};

function openDatabase(name: string) {
  const file = path.join(phone.dir, path.basename(name));
  let sql = new Database(file);
  if (name === "kaata.db" && !database?.open) database = sql;
  const run = async (query: string, args: any[], work: () => any) => {
    await tick();
    try {
      return work();
    } catch (error) {
      databaseErrors.push(`${(error as Error).message}  <-  ${query.replace(/\s+/g, " ")}`);
      throw error;
    }
  };
  const all = (query: string, args: any[]) => {
    const statement = sql.prepare(query);
    return statement.reader ? statement.all(...values(args)) : (statement.run(...values(args)), []);
  };
  const db = {
    execAsync: (query: string) => run(query, [], () => void sql.exec(query)),
    runAsync: (query: string, ...args: any[]) =>
      run(query, args, () => {
        const statement = sql.prepare(query);
        if (statement.reader)
          return { changes: statement.all(...values(args)).length, lastInsertRowId: 0 };
        const { changes, lastInsertRowid } = statement.run(...values(args));
        return { changes, lastInsertRowId: Number(lastInsertRowid) };
      }),
    getAllAsync: (query: string, ...args: any[]) => run(query, args, () => all(query, args)),
    getFirstAsync: (query: string, ...args: any[]) =>
      run(query, args, () => all(query, args)[0] ?? null),
    getEachAsync: async function* (query: string, ...args: any[]) {
      yield* all(query, args);
    },
    getAllSync: (query: string, ...args: any[]) => all(query, args),
    getFirstSync: (query: string, ...args: any[]) => all(query, args)[0] ?? null,
    runSync: (query: string, ...args: any[]) => sql.prepare(query).run(...values(args)),
    execSync: (query: string) => void sql.exec(query),
    // The same order of calls as expo-sqlite.
    withTransactionAsync: async (work: () => Promise<void>) => {
      try {
        await db.execAsync("BEGIN");
        await work();
        await db.execAsync("COMMIT");
      } catch (error) {
        await db.execAsync("ROLLBACK");
        throw error;
      }
    },
    isInTransactionSync: () => sql.inTransaction,
    isInTransactionAsync: async () => sql.inTransaction,
    closeAsync: async () => void sql.close(),
    copyTo: (target: string) => sql.backup(target),
    replaceWith: async (source: { copyTo(target: string): Promise<unknown> }) => {
      sql.close();
      await source.copyTo(file);
      sql = new Database(file);
    },
  };
  return db;
}

/** A file in the phone's database folder. */
class PhoneFile {
  uri: string;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
  }
  get path() {
    const file = path.resolve(this.uri.replace(/^file:\/\//, ""));
    if (path.dirname(file) !== path.resolve(phone.dir)) throw new Error("Outside the phone");
    return file;
  }
  get exists() {
    return fs.existsSync(this.path);
  }
  get size() {
    return this.exists ? fs.statSync(this.path).size : 0;
  }
  bytesSync = () => new Uint8Array(fs.readFileSync(this.path));
  textSync = () => fs.readFileSync(this.path, "utf8");
  writeSync = (value: string | Uint8Array) => fs.writeFileSync(this.path, value);
  delete = () => fs.unlinkSync(this.path);
  moveSync(to: PhoneFile) {
    fs.renameSync(this.path, to.path);
    this.uri = to.uri;
  }
}

/** The phone's keychain, kept beside the database. */
export const keychain = {
  read(): Record<string, string> {
    const file = path.join(phone.dir, "keychain.json");
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  },
  write(key: string, value: string | null) {
    const { [key]: _old, ...rest } = keychain.read();
    const all = value === null ? rest : { ...rest, [key]: value };
    fs.writeFileSync(path.join(phone.dir, "keychain.json"), JSON.stringify(all));
  },
};

// Anything else from the phone does nothing and never fails.
const nothing: any = new Proxy(function () {}, {
  get: (_target, key) =>
    key === Symbol.toPrimitive
      ? () => ""
      : typeof key === "symbol" || key === "then"
        ? undefined
        : nothing,
  apply: () => undefined,
  construct: () => nothing,
});
const partly = (own: object) =>
  new Proxy(Object.assign(own, { __esModule: true }) as any, {
    get: (target, key) =>
      key in target ? target[key] : typeof key === "symbol" || key === "then" ? undefined : nothing,
  });
const digest = (algorithm: string, data: string | Uint8Array) =>
  createHash(algorithm.replace("-", "").toLowerCase()).update(data);
const listener = { remove() {} };
const native: Record<string, any> = {
  "expo-sqlite": partly({
    openDatabaseAsync: async (name: string) => openDatabase(name),
    openDatabaseSync: openDatabase,
    get defaultDatabaseDirectory() {
      return phone.dir;
    },
    backupDatabaseAsync: ({ sourceDatabase, destDatabase }: any) =>
      destDatabase.replaceWith(sourceDatabase),
  }),
  "expo-application": partly({ nativeApplicationVersion: "0.0.0" }),
  "expo-file-system": partly({ File: PhoneFile }),
  "expo-secure-store": partly({
    getItemAsync: async (key: string) => (await tick(), keychain.read()[key] ?? null),
    setItemAsync: async (key: string, value: string) => (await tick(), keychain.write(key, value)),
    deleteItemAsync: async (key: string) => (await tick(), keychain.write(key, null)),
    getItem: (key: string) => keychain.read()[key] ?? null,
    isAvailableAsync: async () => true,
  }),
  "expo-crypto": partly({
    randomUUID,
    getRandomBytes: (length: number) => new Uint8Array(randomBytes(length)),
    getRandomBytesAsync: async (length: number) => new Uint8Array(randomBytes(length)),
    getRandomValues: (array: any) => crypto.getRandomValues(array),
    CryptoDigestAlgorithm: { SHA256: "SHA-256", SHA512: "SHA-512" },
    CryptoEncoding: { HEX: "hex", BASE64: "base64" },
    digestStringAsync: async (algorithm: string, text: string, options?: any) =>
      digest(algorithm, text).digest(options?.encoding ?? "hex"),
    digest: async (algorithm: string, data: any) =>
      new Uint8Array(digest(algorithm, new Uint8Array(data)).digest()).buffer,
  }),
  "expo-network": partly({
    getNetworkStateAsync: async () => ({ isConnected: false, isInternetReachable: false }),
    addNetworkStateListener: () => listener,
  }),
  "expo-localization": partly({ getLocales: () => [{ languageCode: "en", regionCode: "AF" }] }),
  "expo-constants": partly({ default: { expoConfig: { version: "0.0.0" } } }),
  "react-native": partly({
    Platform: {
      OS: "android",
      Version: 34,
      select: (options: any) => options.android ?? options.native ?? options.default,
    },
    AppState: { currentState: "active", addEventListener: () => listener },
    I18nManager: { isRTL: false, allowRTL() {}, forceRTL() {} },
  }),
  expo: partly({ isRunningInExpoGo: () => false, requireOptionalNativeModule: () => null }),
  "expo-modules-core": partly({ requireOptionalNativeModule: () => null }),
};
const isNative = /^(expo|@expo|react-native|@react-native)([-/]|$)/;

// App files are compiled here, so that their import() also gets the stand-ins.
const loader = Module as any;
for (const extension of [".ts", ".tsx"])
  loader._extensions[extension] = (module: any, file: string) => {
    const { code } = transformSync(fs.readFileSync(file, "utf8"), {
      loader: extension === ".tsx" ? "tsx" : "ts",
      format: "cjs",
      target: "node22",
      jsx: "automatic",
      supported: { "dynamic-import": false },
      sourcefile: file,
      sourcemap: "inline",
    });
    module._compile(code, file);
  };
const load = loader._load;
loader._load = function (request: string, parent: any) {
  if (native[request]) return native[request];
  if (isNative.test(request)) return nothing;
  if (/(^|\/)modules\/kaata-/.test(request)) return nothing;
  return load.apply(this, arguments);
};

export const lib = (name: string): any => require(path.join(APP, "lib", name));

/** The steps of app/_layout.tsx before its first screen, in the same order. */
export async function startApp(dir: string) {
  phone.dir = dir;
  fs.mkdirSync(dir, { recursive: true });
  const tx = lib("db-tx");
  const db = lib("db");
  const restored = await lib("personal-backup-db").finishPendingPersonalBackupRestore();
  const installId = await lib("install-id").ensureInstallId();
  tx.setInstallIdCache(installId);
  const schemaGap = await db.initDb({ installId });
  await tx.primeActiveVaultId();
  await db.healActiveVaultId();
  await tx.primeActiveVaultId();
  await tx.refreshAccountIdCache();
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())?.user_id ?? null);
  await lib("mesh/device-key").ensureDeviceKey({ interactive: true });
  await lib("projection/sweep").sweepAllQuarantinedVaults();
  if (schemaGap) await lib("crash-report").reportSchemaGap(installId, schemaGap);
  return { restored, installId };
}

/** Sign this phone in without asking a server. */
export async function signIn(account: string, installId: string) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { account_id: account, install_id: installId, exp: 4102444800 };
  keychain.write("kaata.session.jwt", `${part({ alg: "none" })}.${part(claims)}.x`);
  await lib("db").setAppMeta("account_id", account);
  await lib("db-tx").refreshAccountIdCache();
}
