import { App } from "@/ui/app-commands";
import { Controllers } from "@/controllers";
import * as Chats from "@/services/assistant/chats";
import * as Connection from "@/services/assistant/provider/connection";
import { providerById } from "@/services/assistant/provider/providers";
import { openEntity, revealEntity } from "@/ui/map/reveal";

Object.assign(window, {
  __fmgWebCommands: {
    openEntity,
    revealEntity,
    configureAssistant(provider: string, model: string, key: string, localUrl?: string) {
      const spec = providerById(provider);
      if (!spec) throw new Error("Unknown provider: " + provider);
      if (!model || (!key && provider !== "local"))
        throw new Error("Set model and FMG_MODEL_KEY (local models only require a model)");
      Connection.save({ provider: spec.id, model, key, localUrl: localUrl || "http://localhost:11434/v1" });
      return { provider: spec.id, model };
    },
    async ask(question: string) {
      if (!Connection.isConnected())
        throw new Error("Configure a model with assistant.configure in this profile or session first");
      await Controllers.Assistant.ask(question);
      const chat = Chats.current();
      return { id: chat?.id, items: chat?.items };
    },
    async run(id: string, query?: string) {
      const command = App.mapCommands.find((command) => command.id === id);
      if (!command) throw new Error("Unknown web command: " + id);
      await command.run(undefined, query);
    },
    list() {
      return App.mapCommands.map(({ id, name, aliases }) => ({ id, name, aliases }));
    },
  },
});
