import { initializeUserBar } from "../../auth/user-bar.js";
import { InteractionPageInput } from "./interaction_input.js";
import { InteractionOnline } from "./interaction_online.js";
import { InteractionPageOutput } from "./interaction_output.js";

const online = new InteractionOnline();
let output;

const input = new InteractionPageInput({
  online,
  onControlError: (error) => output.showControlError(error),
  onActionError: (error) => output.showActionError(error),
  onDraftChange: () => output.render(),
  onExportCached: () => output.exportCachedReplay(),
});

output = new InteractionPageOutput(online, input);

input.bindControls();
output.initialize();
void initializeUserBar();
online.connect();
