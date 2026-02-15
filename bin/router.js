#!/usr/bin/env node
/**
 * CLI for Agent Task Router
 */
import { getDb, closeDb } from '../src/db.js';
import { registerAgent, listAgents, getAgent, unregisterAgent } from '../src/registry.js';
import { submitTask, listTasks, getTask, completeTask, routePending, checkTimeouts } from '../src/router.js';

const args = process.argv.slice(2);
const cmd = args[0];

function usage() {
  console.log(`agent-router — AI Agent Task Router CLI

Commands:
  serve                     Start the HTTP API server
  agents list               List registered agents
  agents register <json>    Register agent from JSON
  agents remove <id>        Unregister agent
  tasks list [--status X]   List tasks
  tasks submit <json>       Submit a task
  tasks complete <id>       Mark task completed
  tasks route-pending       Route all pending tasks
  tasks check-timeouts      Check for timed-out tasks
  stats                     Show router statistics

Examples:
  agent-router serve
  agent-router agents register '{"name":"Forge","capabilities":["coding","research"]}'
  agent-router tasks submit '{"title":"Review PR","requiredSkills":["coding"]}'
  agent-router tasks list --status pending
`);
}

try {
  getDb();

  if (!cmd || cmd === '--help' || cmd === '-h') {
    usage();
    process.exit(0);
  }

  if (cmd === 'serve') {
    // Dynamic import to start server
    await import('../src/server.js');
    // Server stays running
  } else if (cmd === 'agents') {
    const sub = args[1];
    if (sub === 'list') {
      const agents = listAgents();
      if (agents.length === 0) {
        console.log('No agents registered.');
      } else {
        for (const a of agents) {
          const skills = a.capabilities.map(c => c.skill).join(', ');
          console.log(`  ${a.id} | ${a.name} | ${a.status} | load: ${a.current_load}/${a.max_concurrent} | skills: ${skills}`);
        }
      }
    } else if (sub === 'register') {
      const data = JSON.parse(args[2]);
      const agent = registerAgent(data);
      console.log(`Registered: ${agent.id} (${agent.name})`);
    } else if (sub === 'remove') {
      const agent = unregisterAgent(args[2]);
      if (agent) console.log(`Removed: ${agent.id} (${agent.name})`);
      else console.log('Agent not found.');
    } else {
      console.log('Unknown agents subcommand. Use: list, register, remove');
    }
  } else if (cmd === 'tasks') {
    const sub = args[1];
    if (sub === 'list') {
      const statusIdx = args.indexOf('--status');
      const status = statusIdx !== -1 ? args[statusIdx + 1] : undefined;
      const tasks = listTasks({ status });
      if (tasks.length === 0) {
        console.log('No tasks found.');
      } else {
        for (const t of tasks) {
          const skills = t.required_skills.join(', ');
          console.log(`  ${t.id} | ${t.title} | ${t.status} | ${t.urgency} | skills: ${skills} | agent: ${t.assigned_to || '-'}`);
        }
      }
    } else if (sub === 'submit') {
      const data = JSON.parse(args[2]);
      const result = submitTask(data);
      console.log(`Task ${result.task.id}: ${result.routing.status}`);
      if (result.routing.agent_name) {
        console.log(`  Assigned to: ${result.routing.agent_name} (score: ${result.routing.score})`);
        console.log(`  Reasons: ${result.routing.reasons.join(', ')}`);
      }
    } else if (sub === 'complete') {
      const result = completeTask(args[2], { success: true });
      console.log(`Task ${args[2]}: ${result.routing.status}`);
    } else if (sub === 'route-pending') {
      const results = routePending();
      console.log(`Routed ${results.length} tasks.`);
    } else if (sub === 'check-timeouts') {
      const results = checkTimeouts();
      console.log(`Checked ${results.length} timed-out tasks.`);
    } else {
      console.log('Unknown tasks subcommand. Use: list, submit, complete, route-pending, check-timeouts');
    }
  } else if (cmd === 'stats') {
    const db = getDb();
    const agents = db.prepare('SELECT COUNT(*) as c FROM agents').get().c;
    const tasks = db.prepare('SELECT COUNT(*) as c FROM tasks').get().c;
    const pending = db.prepare("SELECT COUNT(*) as c FROM tasks WHERE status = 'pending'").get().c;
    const completed = db.prepare("SELECT COUNT(*) as c FROM tasks WHERE status = 'completed'").get().c;
    const escalated = db.prepare("SELECT COUNT(*) as c FROM tasks WHERE status = 'escalated'").get().c;
    console.log(`Agents: ${agents} | Tasks: ${tasks} | Pending: ${pending} | Completed: ${completed} | Escalated: ${escalated}`);
  } else {
    console.log(`Unknown command: ${cmd}`);
    usage();
    process.exit(1);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
} finally {
  if (cmd !== 'serve') closeDb();
}
