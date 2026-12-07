import * as Blockly from 'blockly'
import { pythonGenerator } from 'blockly/python'

/*
 * MODELO "TREM DE CONTÊINERES"
 *
 * 1) Peças simples (comentário, definir, idade, =, 20, imprimir...) são IRMÃS: ficam lado a lado
 *    na mesma fileira. Cada peça tem um conector à esquerda (previous) e outro à direita (next).
 *    Nenhuma peça fica "dentro" de outra.
 *
 * 2) Só os contêineres (para, enquanto, se, função) têm uma abertura. Para colocar comandos
 *    dentro deles, é preciso encaixar as peças no interior do contêiner (entrada de instruções).
 *
 * 3) Cada fileira vira código Python. Dentro da fileira, uma peça "iniciadora" (comentário,
 *    definir, imprimir, retornar, para, se, enquanto, função) começa uma nova linha.
 */

export const PIECE = 'Piece'
const PIECE_TYPES = new Set()
export const isPiece = (block) => PIECE_TYPES.has(block.type)

const NL = '\n'
const sanitizeName = (raw, fallback = 'variavel') => String(raw).trim().replace(/[^a-zA-Z0-9_]/g, '_') || fallback

// ---------- utilidades de texto ----------
const tidy = (code) => code.replace(/\n{2,}/g, NL).replace(/^\n+|\n+$/g, '')
const inline = (code) => tidy(code).replace(/\n/g, ' ')
const indent = (code) => (code ? code.split(NL).map((line) => pythonGenerator.INDENT + line).join(NL) : '')
// "imprimir" abre `print(`; o parêntese é fechado no fim de cada linha.
const closeCalls = (code) => code.split(NL).map((line) => (/^\s*print\(/.test(line) ? `${line})` : line)).join(NL)

function join(left, right) {
  if (!right) return left
  if (!left) return right
  if (left.endsWith('(') || right.startsWith(')') || left.endsWith(NL) || right.startsWith(NL)) return `${left}${right}`
  return `${left} ${right}`
}

const sub = (block, name) => pythonGenerator.blockToCode(block.getInputTargetBlock(name)) || ''
const bodyOf = (block, name = 'DO') => indent(tidy(sub(block, name))) || `${pythonGenerator.INDENT}pass`
const condOf = (block) => inline(sub(block, 'COND')) || 'True'

function addHiddenField(block, name, value) {
  block.appendDummyInput(`${name}_HIDDEN`).appendField(new Blockly.FieldTextInput(value), name).setVisible(false)
}

// ---------- definição de peças ----------
function definePiece(type, colour, build, generate) {
  PIECE_TYPES.add(type)
  Blockly.Blocks[type] = {
    init() {
      build(this)
      this.setPreviousStatement(true, PIECE)
      this.setNextStatement(true, PIECE)
      this.setColour(colour)
    },
  }
  pythonGenerator.forBlock[type] = generate
}

function defineToken(type, colour, buildFields, ownCode) {
  definePiece(type, colour, (block) => buildFields(block.appendDummyInput(), block), ownCode)
}

function defineCall(type, label, prefix = '') {
  defineToken(type, '#6366f1',
    (input) => input.appendField(label)
      .appendField(new Blockly.FieldTextInput('minha_funcao'), 'NAME')
      .appendField('(').appendField(new Blockly.FieldTextInput(''), 'ARGS').appendField(')'),
    (block) => `${prefix}${sanitizeName(block.getFieldValue('NAME'), 'minha_funcao')}(${block.getFieldValue('ARGS')})`)
}

function defineOperator(type, colour, options) {
  defineToken(type, colour,
    (input) => input.appendField(new Blockly.FieldDropdown(options), 'OP'),
    (block) => block.getFieldValue('OP'))
}

const slot = (block, name, label) => block.appendStatementInput(name).setCheck(PIECE).appendField(label)

let registered = false

export function registerPythonBlocks() {
  if (registered) return
  registered = true

  // Um conjunto de peças lado a lado ocupa largura somada e a altura da maior (e não empilha na vertical).
  const nativeSize = Blockly.BlockSvg.prototype.getHeightWidth
  Blockly.BlockSvg.prototype.getHeightWidth = function () {
    if (!isPiece(this)) return nativeSize.call(this)
    let { width, height } = this
    const next = this.getNextBlock()
    if (next) {
      const rest = next.getHeightWidth()
      width += rest.width
      height = Math.max(height, rest.height)
    }
    return { width, height }
  }

  // Junta o código das peças da fileira; só a cabeça de cada fileira é "finalizada".
  const nativeScrub = pythonGenerator.scrub_
  pythonGenerator.scrub_ = function (block, code, opt_thisOnly) {
    if (!isPiece(block)) return nativeScrub.call(this, block, code, opt_thisOnly)
    const next = block.getNextBlock()
    const nextCode = opt_thisOnly || !next ? '' : this.blockToCode(next)
    const all = join(code, nextCode)
    return block.previousConnection?.isConnected() ? all : closeCalls(tidy(all))
  }

  // ---- Peças que iniciam uma linha ----
  defineToken('py_comment', '#64748b',
    (input, block) => {
      input.appendField('comentário')
      addHiddenField(block, 'TEXT', 'Explique seu código')
    },
    (block) => `${NL}# ${block.getFieldValue('TEXT')}${NL}`)

  defineToken('py_assign', '#8b5cf6', (input) => input.appendField('definir'), () => NL)
  defineToken('text_print', '#0ea5e9', (input) => input.appendField('imprimir'), () => `${NL}print(`)
  defineToken('py_return', '#6366f1', (input) => input.appendField('retornar'), () => `${NL}return`)
  defineCall('py_call_statement', 'executar função', NL)

  // ---- Peças de valor ----
  defineToken('py_num', '#f59e0b',
    (input) => input.appendField(new Blockly.FieldNumber(0), 'NUM'),
    (block) => String(block.getFieldValue('NUM')))

  defineToken('py_text', '#0ea5e9',
    (input) => input.appendField(new Blockly.FieldTextInput('texto'), 'TEXT'),
    (block) => pythonGenerator.quote_(block.getFieldValue('TEXT')))

  defineToken('py_variable', '#8b5cf6',
    (input) => input.appendField(new Blockly.FieldTextInput('idade'), 'NAME'),
    (block) => sanitizeName(block.getFieldValue('NAME')))

  defineToken('py_input', '#0ea5e9',
    (input, block) => {
      input.appendField('entrada')
      addHiddenField(block, 'PROMPT', 'Digite um valor')
    },
    (block) => `input(${JSON.stringify(block.getFieldValue('PROMPT'))})`)

  defineCall('py_call', 'chamar')

  defineOperator('py_op_assign', '#8b5cf6', [['=', '=']])
  defineOperator('py_op_math', '#f59e0b', [['+', '+'], ['−', '-'], ['×', '*'], ['÷', '/'], ['// (divisão inteira)', '//'], ['% (resto)', '%'], ['** (potência)', '**']])
  defineOperator('py_op_compare', '#e11d48', [['==', '=='], ['≠', '!='], ['<', '<'], ['>', '>'], ['≤', '<='], ['≥', '>=']])
  defineOperator('py_op_logic', '#e11d48', [['e', 'and'], ['ou', 'or'], ['não', 'not']])
  defineOperator('py_paren', '#f59e0b', [['(', '('], [')', ')']])

  // ---- Contêineres: precisam ser "abertos" (peças encaixadas no interior) ----
  definePiece('controls_for', '#14b8a6',
    (block) => {
      block.appendDummyInput()
        .appendField('para').appendField(new Blockly.FieldTextInput('i'), 'VAR')
        .appendField('de').appendField(new Blockly.FieldTextInput('1'), 'FROM')
        .appendField('até').appendField(new Blockly.FieldTextInput('10'), 'TO')
        .appendField('passo').appendField(new Blockly.FieldTextInput('1'), 'BY')
      slot(block, 'DO', 'faça')
    },
    (block) => {
      const variable = sanitizeName(block.getFieldValue('VAR'), 'i')
      const from = block.getFieldValue('FROM').trim() || '0'
      const to = block.getFieldValue('TO').trim() || '0'
      const by = block.getFieldValue('BY').trim() || '1'
      return `${NL}for ${variable} in range(${from}, ${to}, ${by}):${NL}${bodyOf(block)}${NL}`
    })

  definePiece('py_while', '#14b8a6',
    (block) => {
      slot(block, 'COND', 'enquanto')
      slot(block, 'DO', 'faça')
    },
    (block) => `${NL}while ${condOf(block)}:${NL}${bodyOf(block)}${NL}`)

  definePiece('py_if', '#ec4899',
    (block) => {
      slot(block, 'COND', 'se')
      slot(block, 'DO', 'então')
      slot(block, 'ELSE', 'senão')
    },
    (block) => {
      const otherwise = indent(tidy(sub(block, 'ELSE')))
      const elseCode = otherwise ? `else:${NL}${otherwise}${NL}` : ''
      return `${NL}if ${condOf(block)}:${NL}${bodyOf(block)}${NL}${elseCode}`
    })

  definePiece('py_function', '#6366f1',
    (block) => {
      block.appendDummyInput()
        .appendField('função').appendField(new Blockly.FieldTextInput('minha_funcao'), 'NAME')
        .appendField('(').appendField(new Blockly.FieldTextInput(''), 'PARAMS').appendField(')')
      slot(block, 'DO', 'faça')
    },
    (block) => `${NL}def ${sanitizeName(block.getFieldValue('NAME'), 'minha_funcao')}(${block.getFieldValue('PARAMS')}):${NL}${bodyOf(block)}${NL}`)
}
