import accounts from "./accounts.mjs";
import relay from "./relay.mjs";
export {Directory} from "./accounts.mjs";
export {DeviceRegistry} from "./devices.mjs";
export {TwinPair} from "./relay.mjs";
export default {
  fetch(request, env) {
    const service = new URL(request.url).pathname === "/v1/link" ? relay : accounts;
    return service.fetch(request, env);
  }
};
