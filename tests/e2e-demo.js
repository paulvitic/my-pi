/**
 * End-to-end demonstration script.
 * 
 * This script demonstrates the full loop:
 * 1. Server starts and waits for extension connection
 * 2. Extension pairs with server
 * 3. Server dispatches navigate/read-field and proposes write-field (approval-gated)
 * 4. Results are captured and audit log is verified
 */

import { ControlServer } from '../services/connection-manager/index.js';
import WebSocket from 'ws';

const SERVER_PORT = 8765;

async function runDemo() {
  console.log('=== Browser Control POC - End-to-End Demo ===\n');
  
  // Start the control server — generates a random pairing code at startup
  const server = new ControlServer({ port: SERVER_PORT });
  
  console.log(`✓ Server started on ws://127.0.0.1:${SERVER_PORT}`);
  console.log(`✓ Pairing code: ${server.pairingCode}\n`);
  
  // Simulate an extension connecting and pairing
  console.log('--- Simulating Extension Connection ---');
  const extension = new WebSocket(`ws://127.0.0.1:${SERVER_PORT}`);
  
  await new Promise((resolve, reject) => {
    extension.on('open', resolve);
    extension.on('error', reject);
  });
  console.log('✓ Extension connected');
  
  // Pair the extension
  await new Promise((resolve) => {
    extension.once('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'pair-ack' && msg.success) {
        console.log('✓ Extension paired successfully');
        resolve();
      }
    });
    extension.send(JSON.stringify({ type: 'pair', token: server.pairingCode }));
  });
  
  // Set up command handler on "extension" side
  extension.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.type === 'command' || msg.type === 'propose') {
      console.log(`  → Extension received ${msg.type}: ${msg.name}`);
      if (msg.type === 'propose') console.log('    (simulating the user clicking Accept)');
      
      // Simulate successful execution
      setTimeout(() => {
        extension.send(JSON.stringify({
          type: 'result',
          id: msg.id,
          outcome: 'success',
          data: { message: `Executed ${msg.name}` }
        }));
        console.log(`  ← Extension sent result for ${msg.name}`);
      }, 100);
    }
  });
  
  console.log('\n--- Dispatching Demo Commands ---\n');
  
  try {
    // Command 1: Navigate
    console.log('Command 1: navigate');
    const result1 = await server.dispatchCommand('navigate', { 
      url: 'https://example.com' 
    });
    console.log(`  Outcome: ${result1.outcome}\n`);
    
    // Command 2: Read field
    console.log('Command 2: read-field');
    const result2 = await server.dispatchCommand('read-field', { 
      selector: '#main-content' 
    });
    console.log(`  Outcome: ${result2.outcome}\n`);
    
    // Command 3: Write field — page mutations require user approval, so
    // this goes through the proposal path rather than a direct command.
    console.log('Command 3: write-field (proposed, approved by user)');
    const result3 = await server.proposeCommand('write-field', { 
      selector: '#input-field', 
      value: 'test-value' 
    }, 'Fill #input-field with "test-value"');
    console.log(`  Outcome: ${result3.outcome}\n`);
    
    // Verify audit log
    console.log('--- Audit Log Verification ---');
    const stats = server.auditLog.getStats();
    console.log(`Total commands dispatched: ${stats.total}`);
    console.log(`Successful: ${stats.success}`);
    console.log(`Failed: ${stats.failure}\n`);
    
    console.log('Audit entries:');
    for (const entry of server.auditLog.getEntries()) {
      console.log(`  - ${entry.name}: ${entry.dispatchOutcome}`);
      if (entry.executionOutcome) {
        console.log(`    Execution: ${entry.executionOutcome}`);
      }
    }
    
    console.log('\n=== Demo Complete ===');
    
  } catch (err) {
    console.error('Demo failed:', err.message);
  } finally {
    extension.close();
    await server.close();
    console.log('\nServer shut down.');
  }
}

// Run the demo
runDemo().catch(console.error);