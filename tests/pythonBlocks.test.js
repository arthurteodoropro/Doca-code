import assert from 'node:assert/strict'
import test from 'node:test'
import * as Blockly from 'blockly'
import { pythonGenerator } from 'blockly/python'
import { PIECE, registerPythonBlocks } from '../src/pythonBlocks.js'

registerPythonBlocks()

const connect = (left, right) => left.nextConnection.connect(right.previousConnection)

test('mantém tokens na mesma expressão e inicia uma linha por comando', (t) => {
  const workspace = new Blockly.Workspace()
  t.after(() => workspace.dispose())

  const assignment = workspace.newBlock('py_assign')
  const variable = workspace.newBlock('py_variable')
  const equals = workspace.newBlock('py_op_assign')
  const assignedNumber = workspace.newBlock('py_num')
  const print = workspace.newBlock('text_print')
  const printedVariable = workspace.newBlock('py_variable')
  const plus = workspace.newBlock('py_op_math')
  const addend = workspace.newBlock('py_num')

  variable.setFieldValue('idade', 'NAME')
  assignedNumber.setFieldValue(20, 'NUM')
  printedVariable.setFieldValue('idade', 'NAME')
  plus.setFieldValue('+', 'OP')
  addend.setFieldValue(5, 'NUM')

  connect(assignment, variable)
  connect(variable, equals)
  connect(equals, assignedNumber)
  connect(assignedNumber, print)
  connect(print, printedVariable)
  connect(printedVariable, plus)
  connect(plus, addend)

  assert.ok(assignment.previousConnection)
  assert.ok(assignment.nextConnection)
  assert.equal(assignment.outputConnection, null)
  assert.deepEqual(variable.previousConnection.getCheck(), [PIECE])
  assert.equal(assignment.getNextBlock(), variable)

  assert.equal(pythonGenerator.workspaceToCode(workspace).trim(), 'idade = 20\nprint(idade + 5)')
})

test('gera funções aninhadas e distingue chamadas em expressões e comandos', (t) => {
  const workspace = new Blockly.Workspace()
  t.after(() => workspace.dispose())

  const outer = workspace.newBlock('py_function')
  outer.setFieldValue('externa', 'NAME')
  const inner = workspace.newBlock('py_function')
  inner.setFieldValue('interna', 'NAME')
  const innerReturn = workspace.newBlock('py_return')
  const answer = workspace.newBlock('py_num')
  answer.setFieldValue(42, 'NUM')
  const outerReturn = workspace.newBlock('py_return')
  const callInner = workspace.newBlock('py_call')
  callInner.setFieldValue('interna', 'NAME')
  const print = workspace.newBlock('text_print')
  const callOuter = workspace.newBlock('py_call')
  callOuter.setFieldValue('externa', 'NAME')

  outer.getInput('DO').connection.connect(inner.previousConnection)
  inner.getInput('DO').connection.connect(innerReturn.previousConnection)
  connect(innerReturn, answer)
  connect(inner, outerReturn)
  connect(outerReturn, callInner)
  connect(outer, print)
  connect(print, callOuter)

  assert.equal(outer.getInputTargetBlock('DO'), inner)
  assert.equal(inner.getInputTargetBlock('DO'), innerReturn)
  const definition = [
    'def externa():',
    `${pythonGenerator.INDENT}def interna():`,
    `${pythonGenerator.INDENT.repeat(2)}return 42`,
    `${pythonGenerator.INDENT}return interna()`,
  ].join('\n')
  assert.equal(pythonGenerator.workspaceToCode(workspace).trimEnd(), `${definition}\nprint(externa())`)

  const executeOuter = workspace.newBlock('py_call_statement')
  executeOuter.setFieldValue('externa', 'NAME')
  print.previousConnection.disconnect()
  connect(outer, executeOuter)
  connect(executeOuter, print)
  assert.equal(pythonGenerator.workspaceToCode(workspace).trimEnd(), `${definition}\nexterna()\nprint(externa())`)

  executeOuter.previousConnection.disconnect()
  print.previousConnection.disconnect()
  connect(outer, print)
  connect(callOuter, executeOuter)
  assert.equal(pythonGenerator.workspaceToCode(workspace).trimEnd(), `${definition}\nprint(externa())\nexterna()`)
})

test('aceita Executar função como primeira peça em faça e entre comandos do corpo', (t) => {
  const workspace = new Blockly.Workspace()
  t.after(() => workspace.dispose())
  const fn = workspace.newBlock('py_function')
  fn.setFieldValue('externa', 'NAME')
  const execute = workspace.newBlock('py_call_statement')
  execute.setFieldValue('registrar', 'NAME')
  execute.setFieldValue('42', 'ARGS')
  const body = fn.getInput('DO').connection
  body.connect(execute.previousConnection)
  assert.equal(body.targetBlock(), execute)

  execute.previousConnection.disconnect()
  const print = workspace.newBlock('text_print')
  const answer = workspace.newBlock('py_num')
  answer.setFieldValue(42, 'NUM')
  body.connect(print.previousConnection)
  connect(print, answer)
  connect(answer, execute)
  const indent = pythonGenerator.INDENT
  assert.equal(pythonGenerator.workspaceToCode(workspace).trimEnd(),
    `def externa():\n${indent}print(42)\n${indent}registrar(42)`)
})
