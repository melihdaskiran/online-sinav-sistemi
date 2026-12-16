import { spawn } from "node:child_process";
import { link, lstat, mkdtemp, open, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const usage = [
  "node scripts/postgres-backup.mjs create <veritabanı> <arşiv-yolu>",
  "node scripts/postgres-backup.mjs restore <arşiv-yolu> <yeni-veritabanı>",
].join("\n");

function databaseConnection(name) {
  if (!name || name.includes("\0") || Buffer.byteLength(name) > 63) {
    throw new Error("Veritabanı adı 1 ile 63 bayt arasında olmalıdır.");
  }
  const quotedName = name.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
  return `dbname='${quotedName}'`;
}

function run(command, args, { input = "ignore", output = "ignore" } = {}) {
  return new Promise((resolveProcess, reject) => {
    const child = spawn(command, args, { stdio: [input, output, "inherit"] });
    child.once("error", (error) =>
      reject(new Error(`${command} başlatılamadı (${error.code ?? error.message}).`)),
    );
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolveProcess();
      } else {
        reject(new Error(`${command} başarısız oldu (${signal ?? code}).`));
      }
    });
  });
}

async function readArchive(path, restoreOptions) {
  const archive = await open(path, "r");
  try {
    await run("pg_restore", ["--format=custom", "--no-password", ...restoreOptions], {
      input: archive.fd,
    });
  } finally {
    await archive.close();
  }
}

async function createBackup(database, destination) {
  const connection = databaseConnection(database);
  const existing = await lstat(destination).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existing) {
    throw new Error("Bu arşiv yolu zaten kullanılıyor.");
  }
  const directory = await mkdtemp(join(dirname(destination), ".exam-backup-"));
  const temporaryArchive = join(directory, "backup.dump");
  try {
    const archive = await open(temporaryArchive, "wx", 0o600);
    try {
      await run("pg_dump", ["--format=custom", "--no-password", "--dbname", connection], {
        output: archive.fd,
      });
      await archive.sync();
    } finally {
      await archive.close();
    }
    await readArchive(temporaryArchive, ["--file=-"]);
    await link(temporaryArchive, destination);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  console.log(`Yedek doğrulandı ve kaydedildi. ${destination}`);
}

async function restoreBackup(path, database) {
  const connection = databaseConnection(database);
  await readArchive(path, ["--file=-"]);
  await run("createdb", [
    "--no-password", "--maintenance-db=postgres", "--template=template0", "--", database,
  ]);
  try {
    await readArchive(path, [
      "--dbname", connection,
      "--single-transaction", "--exit-on-error", "--no-owner", "--no-privileges",
    ]);
  } catch (error) {
    throw new Error(`Geri yükleme başarısız oldu. Yeni oluşturulan veritabanı inceleme için ayrıldı. ${error.message}`);
  }
  console.log(`Arşiv yeni veritabanına geri yüklendi. ${database}`);
}

try {
  const [action, first, second, ...extra] = process.argv.slice(2);
  if (!first || !second || extra.length || !["create", "restore"].includes(action)) {
    throw new Error(usage);
  }
  if (action === "create") {
    await createBackup(first, resolve(second));
  } else {
    await restoreBackup(resolve(first), second);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
