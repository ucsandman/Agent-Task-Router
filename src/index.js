/**
 * Agent Task Router — public API
 */
export { getDb, closeDb } from './db.js';
export { registerAgent, getAgent, listAgents, updateAgentStatus, heartbeat, unregisterAgent, findAgentsBySkill, getAgentMetrics, updateMetrics } from './registry.js';
export { findBestMatch, rankAgents } from './matcher.js';
export { submitTask, getTask, listTasks, completeTask, routePending, checkTimeouts, routeTask, getRoutingLog } from './router.js';
