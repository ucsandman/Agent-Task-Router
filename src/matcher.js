/**
 * Task-to-Agent Matching Engine
 *
 * Scores agents based on:
 * 1. Capability match (40 pts)
 * 2. Availability / load (20 pts)
 * 3. Performance history (25 pts)
 * 4. Skill priority (15 pts)
 * + Urgency bonus for idle agents on critical tasks
 */
import { queryAll } from './db.js';

export function findBestMatch(task, candidates) {
  const requiredSkills = typeof task.required_skills === 'string'
    ? JSON.parse(task.required_skills || '[]')
    : (task.required_skills || []);

  if (requiredSkills.length === 0) {
    const available = candidates
      .filter(a => a.status === 'available' && a.current_load < a.max_concurrent)
      .sort((a, b) => a.current_load - b.current_load);

    if (available.length === 0) return null;
    return { agent: available[0], score: 1.0, reasons: ['No skill requirements, routed to least-loaded agent'] };
  }

  const scored = candidates
    .filter(a => a.status === 'available' && a.current_load < a.max_concurrent)
    .map(agent => scoreAgent(agent, requiredSkills, task))
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.length > 0 ? scored[0] : null;
}

function scoreAgent(agent, requiredSkills, task) {
  const reasons = [];
  let score = 0;

  // 1. Capability match (0-40)
  const agentSkills = agent.capabilities.map(c => c.skill);
  const matched = requiredSkills.filter(s => agentSkills.includes(s));
  const coverage = matched.length / requiredSkills.length;

  if (coverage === 0) return { agent, score: 0, reasons: ['No matching skills'] };

  score += coverage * 40;
  reasons.push(`Skill match: ${matched.length}/${requiredSkills.length} (${Math.round(coverage * 100)}%)`);

  // 2. Availability (0-20)
  const loadRatio = agent.current_load / agent.max_concurrent;
  score += (1 - loadRatio) * 20;
  reasons.push(`Load: ${agent.current_load}/${agent.max_concurrent} (${Math.round((1 - loadRatio) * 100)}% free)`);

  // 3. Performance history (0-25)
  const placeholders = requiredSkills.map(() => '?').join(',');
  const metrics = queryAll(
    `SELECT * FROM agent_metrics WHERE agent_id = ? AND skill IN (${placeholders})`,
    [agent.id, ...requiredSkills]
  );

  if (metrics.length > 0) {
    const total = metrics.reduce((sum, m) => sum + m.total_tasks, 0);
    const successful = metrics.reduce((sum, m) => sum + m.successful_tasks, 0);
    const rate = total > 0 ? successful / total : 0.5;
    score += rate * 25;
    reasons.push(`Success rate: ${Math.round(rate * 100)}% (${total} tasks)`);
  } else {
    score += 12.5;
    reasons.push('No performance history (neutral score)');
  }

  // 4. Skill priority (0-15)
  const prioritySum = agent.capabilities
    .filter(c => requiredSkills.includes(c.skill))
    .reduce((sum, c) => sum + c.priority, 0);
  const maxPriority = requiredSkills.length * 10;
  score += maxPriority > 0 ? (prioritySum / maxPriority) * 15 : 0;
  if (prioritySum > 0) reasons.push(`Skill priority bonus: ${prioritySum}`);

  // 5. Urgency boost
  const urgency = task.urgency || 'normal';
  if (urgency === 'critical' && agent.current_load === 0) {
    score += 10;
    reasons.push('Urgency boost: idle agent for critical task');
  }

  return { agent, score: Math.round(score * 100) / 100, reasons };
}

export function rankAgents(task, candidates) {
  const requiredSkills = typeof task.required_skills === 'string'
    ? JSON.parse(task.required_skills || '[]')
    : (task.required_skills || []);

  return candidates
    .map(agent => scoreAgent(agent, requiredSkills, task))
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score);
}
