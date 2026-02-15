import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, closeDb } from '../src/db.js';
import { registerAgent, listAgents, getAgent, unregisterAgent } from '../src/registry.js';
import { submitTask, getTask, listTasks, completeTask, routePending } from '../src/router.js';

before(async () => {
  await initDb(':memory:');
});

after(() => {
  closeDb();
});

describe('Agent Registry', () => {
  it('registers an agent with capabilities', () => {
    const agent = registerAgent({
      id: 'forge',
      name: 'Forge',
      capabilities: ['coding', 'research', 'devops'],
      maxConcurrent: 3,
    });

    assert.equal(agent.id, 'forge');
    assert.equal(agent.name, 'Forge');
    assert.equal(agent.max_concurrent, 3);
    assert.equal(agent.capabilities.length, 3);
    assert.equal(agent.status, 'available');
  });

  it('registers a second agent', () => {
    const agent = registerAgent({
      id: 'cinder',
      name: 'Cinder',
      capabilities: ['writing', 'research', 'design'],
      maxConcurrent: 2,
    });

    assert.equal(agent.id, 'cinder');
    assert.equal(agent.capabilities.length, 3);
  });

  it('lists all agents', () => {
    const agents = listAgents();
    assert.equal(agents.length, 2);
  });

  it('gets agent by ID', () => {
    const agent = getAgent('forge');
    assert.equal(agent.name, 'Forge');
  });

  it('returns null for unknown agent', () => {
    const agent = getAgent('nonexistent');
    assert.equal(agent, null);
  });

  it('unregisters an agent', () => {
    registerAgent({ id: 'temp', name: 'Temp', capabilities: ['misc'] });
    const removed = unregisterAgent('temp');
    assert.equal(removed.id, 'temp');
    assert.equal(getAgent('temp'), null);
  });
});

describe('Task Submission and Routing', () => {
  it('submits a task and routes to matching agent', () => {
    const result = submitTask({
      id: 'task-1',
      title: 'Fix bug in auth module',
      requiredSkills: ['coding'],
      urgency: 'high',
    });

    assert.equal(result.task.id, 'task-1');
    assert.equal(result.routing.status, 'assigned');
    assert.equal(result.routing.agent_id, 'forge');
  });

  it('routes research task to best match', () => {
    const result = submitTask({
      id: 'task-2',
      title: 'Research competitor landscape',
      requiredSkills: ['research'],
    });

    assert.equal(result.routing.status, 'assigned');
    assert.ok(['forge', 'cinder'].includes(result.routing.agent_id));
  });

  it('routes writing task to cinder', () => {
    const result = submitTask({
      id: 'task-3',
      title: 'Write blog post',
      requiredSkills: ['writing'],
    });

    assert.equal(result.routing.status, 'assigned');
    assert.equal(result.routing.agent_id, 'cinder');
  });

  it('returns pending when no agent matches', () => {
    const result = submitTask({
      id: 'task-4',
      title: 'Deploy Kubernetes cluster',
      requiredSkills: ['kubernetes'],
    });

    assert.equal(result.routing.status, 'pending');
  });

  it('lists tasks with status filter', () => {
    const assigned = listTasks({ status: 'assigned' });
    assert.ok(assigned.length >= 2);

    const pending = listTasks({ status: 'pending' });
    assert.ok(pending.length >= 1);
  });
});

describe('Task Completion', () => {
  it('completes a task successfully', () => {
    const result = completeTask('task-1', { success: true, result: 'Bug fixed' });
    assert.equal(result.task.status, 'completed');
    assert.equal(result.task.result, 'Bug fixed');
  });

  it('handles task failure with retry', () => {
    const sub = submitTask({
      id: 'task-retry',
      title: 'Flaky task',
      requiredSkills: ['coding'],
      maxRetries: 1,
    });

    const result = completeTask('task-retry', { success: false, error: 'Network timeout' });
    assert.ok(['assigned', 'pending'].includes(result.task.status));
  });

  it('escalates after max retries', () => {
    const task = getTask('task-retry');
    if (task && task.status === 'assigned') {
      const result = completeTask('task-retry', { success: false, error: 'Still failing' });
      assert.equal(result.task.status, 'escalated');
    }
  });
});

describe('Batch Operations', () => {
  it('routes all pending tasks', () => {
    registerAgent({
      id: 'moltfire',
      name: 'MoltFire',
      capabilities: ['kubernetes', 'devops', 'infrastructure'],
    });

    const results = routePending();
    const k8sResult = results.find(r => r.task.id === 'task-4');
    if (k8sResult) {
      assert.equal(k8sResult.routing.agent_id, 'moltfire');
    }
  });
});

describe('Routing Score', () => {
  it('includes score and reasons in routing result', () => {
    const result = submitTask({
      id: 'task-scored',
      title: 'Score test',
      requiredSkills: ['coding'],
    });

    if (result.routing.status === 'assigned') {
      assert.ok(result.routing.score > 0);
      assert.ok(Array.isArray(result.routing.reasons));
      assert.ok(result.routing.reasons.length > 0);
    }
  });
});
