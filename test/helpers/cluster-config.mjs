// The connection config file's resolution — `_common.py`'s CONFIG_ENV and
// DEFAULT_CONFIG, mirrored, and pinned equal by the fixed scripts' boundary
// suite: the file `THETA_CLUSTER_CONFIG` names, else
// `~/.config/theta/cluster.json`. The leak sweep learns its private values
// from the file it names; nothing here reads the file.

import { homedir } from "node:os";
import path from "node:path";

const CONFIG_ENV = "THETA_CLUSTER_CONFIG";
const CONFIG_DEFAULT = "~/.config/theta/cluster.json";

export function clusterConfigFile() {
	const configured = process.env[CONFIG_ENV];
	const file =
		configured !== undefined && configured !== "" ? configured : CONFIG_DEFAULT;
	return file.startsWith("~") ? path.join(homedir(), file.slice(1)) : file;
}
