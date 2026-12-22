// Use the desktop icon in Explorer, Start, and the taskbar as well as in Electron.
import { readFileSync, writeFileSync } from "node:fs";
import { NtExecutable, NtExecutableResource, Resource, Data } from "../../prototype/node_modules/resedit/dist/index.js";
const target = process.argv[2];
const exe = NtExecutable.from(readFileSync(target));
const resources = NtExecutableResource.from(exe);
const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
if (groups.length !== 1) throw Error("Unexpected Electron icon groups");
const {id, lang} = groups[0];
const icon = Data.IconFile.from(readFileSync(new URL("icon.ico", import.meta.url)));
Resource.IconGroupEntry.replaceIconsForResource(
  resources.entries, id, lang, icon.icons.map(item => item.data),
);
resources.outputResource(exe);
writeFileSync(target, new Uint8Array(exe.generate()));
