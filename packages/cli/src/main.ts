#!/usr/bin/env node
import { type CommandTable, cmd, bold, red, cyan, say } from './command-context.js';
import { projectCommands } from './project-commands.js';
import { writingCommands } from './writing-commands.js';
import { editorialCommands } from './editorial-commands.js';
import { revisionCommands } from './revision-commands.js';
import { evaluationCommands } from './evaluation-commands.js';

const commands: CommandTable = {
  help: {
    help: 'Show this help',
    run() {
      say(bold('quillgon') + ' — the story graph is the source; prose is compiled output.\n');
      for (const [k, v] of Object.entries(commands)) say(`  ${cyan(k.padEnd(10))} ${v.help}`);
      say(`\nOptions: --dir <book>  --yes (accept defaults)  --record <dir> / --replay <dir> (model fixtures)`);
    },
  },
  ...projectCommands,
  ...writingCommands,
  ...editorialCommands,
  ...revisionCommands,
  ...evaluationCommands,
};

const command = commands[cmd];
if (!command) {
  console.error(red(`Unknown command "${cmd}".`));
  commands.help.run();
  process.exit(1);
}
try {
  await command.run();
} catch (e) {
  console.error(red(`✗ ${(e as Error).message}`));
  process.exitCode = 1;
}
