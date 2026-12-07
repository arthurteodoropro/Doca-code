import { useEffect, useRef, useState } from 'react'
import * as Blockly from 'blockly'
import { pythonGenerator } from 'blockly/python'
import { registerPythonBlocks, isPiece } from '../pythonBlocks.js'

const RECTANGULAR_RENDERER = 'pyblocks_rectangular'
const CONTAINER_THEME = 'pyblocks_container'

const RIB_SPACING = 12
const HARDWARE = { fill: '#cbd5e1', stroke: '#64748b' }
const SCOPE_GUTTER = 14
const FLOOR_CLEARANCE = 12
const scopedLayouts = new WeakMap()
const floorPieceHeights = new WeakMap()

class ContainerPathObject extends Blockly.zelos.PathObject {
  constructor(root, style, constants) {
    super(root, style, constants)
    const layer = (attrs) =>
      Blockly.utils.dom.createSvgElement('path', { 'pointer-events': 'none', ...attrs }, this.svgRoot)

    this.decor = {
      ribShadow: layer({ fill: 'none', stroke: 'rgba(0,0,0,0.26)', 'stroke-width': 3 }),
      ribLight: layer({ fill: 'none', stroke: 'rgba(255,255,255,0.20)', 'stroke-width': 1 }),
      compartments: layer({ fill: 'rgba(0,0,0,0.28)', stroke: 'rgba(255,255,255,0.32)' }),
      floorGuides: layer({ fill: 'none', stroke: 'rgba(255,255,255,0.62)', 'stroke-dasharray': '4 5' }),
      topLight: layer({ fill: 'none', stroke: 'rgba(255,255,255,0.45)', 'stroke-width': 2 }),
      bottomShade: layer({ fill: 'none', stroke: 'rgba(0,0,0,0.35)', 'stroke-width': 2 }),
      hardware: layer({ fill: HARDWARE.fill, stroke: HARDWARE.stroke, 'stroke-width': 0.8, 'stroke-linejoin': 'round' }),
    }
  }

  applyColour(block) {
    super.applyColour(block)
    this.svgRoot.classList.toggle('pb-solid', !block.isShadow())
  }

  setDecor(paths) {
    for (const [key, element] of Object.entries(this.decor)) {
      element.setAttribute('d', paths ? paths[key] : '')
    }
  }
}

class RectangularConstants extends Blockly.zelos.ConstantProvider {
  init() {
    super.init()
    this.CORNER_RADIUS = 0
    this.EMPTY_STATEMENT_INPUT_HEIGHT = 48
    this.ROUNDED = this.makeSquared()
    this.HEXAGONAL = this.makeSquared()
  }
}

class RectangularDrawer extends Blockly.zelos.Drawer {
  drawStatementInput_(row) {
    this.outlinePath_ += `H ${row.xPos + row.width} V ${row.yPos + row.height}`
    this.positionStatementInputConnection_(row)
  }

  drawOutline_() {
    super.drawOutline_()
    const connectionOutline = this.outlinePath_
    const { startX, startY, width, height } = this.info_
    const inset = 5
    const innerLeft = startX + inset
    const innerTop = startY + inset
    const innerRight = width - inset
    const innerBottom = height - inset

    this.outlinePath_ = `${connectionOutline} M ${innerLeft} ${innerTop} H ${innerRight} V ${innerBottom} H ${innerLeft} Z`
  }

  // Dentro de um contêiner aberto, o conector fica no meio da altura, para as peças ficarem lado a lado.
  positionStatementInputConnection_(row) {
    const last = row.getLastInput?.()
    const connection = last?.connectionModel ?? last?.input?.connection
    if (connection) connection.setOffsetInBlock(row.statementEdge, row.yPos + row.height / 2)
  }

  draw() {
    super.draw()
    const block = this.block_
    block.pathObject.setDecor?.(this.buildDecor())
    if (isPiece(block)) {
      // Peças se conectam pela esquerda (previous) e pela direita (next), no meio da altura.
      const { startX, startY, width, height } = this.info_
      const midY = (startY + height) / 2
      block.previousConnection?.setOffsetInBlock(startX, midY)
      block.nextConnection?.setOffsetInBlock(width, midY)
    }
  }

  buildDecor() {
    const { startX, startY, width, height } = this.info_
    const bodyW = width - startX
    const bodyH = height - startY
    if (this.block_.isInsertionMarker() || this.block_.isShadow() || bodyW < 30 || bodyH < 24) return null

    const ribLimit = width - 16

    let ribShadow = ''
    let ribLight = ''
    let compartments = ''
    let floorGuides = ''
    const scoped = scopedLayouts.has(this.block_)
    for (const row of this.info_.rows) {
      if (!row.hasStatement) continue
      const left = row.statementEdge
      const right = row.xPos + row.width - 6
      const top = row.yPos + 3
      const bottom = row.yPos + row.height - 3
      compartments += `M ${left} ${top} H ${right} V ${bottom} H ${left} Z `
      if (scoped && !row.getLastInput()?.connectionModel.targetBlock()) {
        const middle = (top + bottom) / 2
        floorGuides += `M ${left} ${middle - 9} V ${middle + 9} M ${left} ${middle} H ${right - 10} `
      }
    }
    for (let x = startX + 18; x < ribLimit; x += RIB_SPACING) {
      ribShadow += `M ${x} ${startY + 8} V ${height - 8} `
      ribLight += `M ${x + 2} ${startY + 8} V ${height - 8} `
    }

    const latches = bodyH > 70 ? 3 : 2
    const latchW = 6
    const latchH = 11
    let hardware = ''
    for (let i = 1; i <= latches; i++) {
      const y = startY + (bodyH * i) / (latches + 1) - latchH / 2
      for (const x of [startX + 1, width - latchW - 1]) {
        hardware += `M ${x} ${y} h ${latchW} v ${latchH} h ${-latchW} Z `
      }
    }

    return {
      ribShadow,
      ribLight,
      compartments,
      floorGuides,
      topLight: `M ${startX + 1} ${startY + 1} H ${width - 1}`,
      bottomShade: `M ${startX + 1} ${height - 1} H ${width - 1}`,
      hardware,
    }
  }
}

const ALIGN_CENTRE = Blockly.inputs?.Align?.CENTRE ?? 0

class RectangularRenderInfo extends Blockly.zelos.RenderInfo {
  // Esconde os conectores verticais do renderer para não desenhar encaixes em cima/embaixo.
  withoutVerticalLinks(run) {
    const block = this.block_
    if (!isPiece(block)) return run()
    const { previousConnection, nextConnection } = block
    block.previousConnection = null
    block.nextConnection = null
    try {
      return run()
    } finally {
      block.previousConnection = previousConnection
      block.nextConnection = nextConnection
    }
  }

  populateTopRow_() {
    this.withoutVerticalLinks(() => super.populateTopRow_())
  }

  populateBottomRow_() {
    this.withoutVerticalLinks(() => super.populateBottomRow_())
  }

  alignRowElements_() {
    const layout = scopedLayouts.get(this.block_)
    if (layout) {
      this.width = Math.max(this.width, layout.width)
      const floors = this.rows.filter((row) => row.hasStatement)
      const trimHeight = this.rows.reduce((sum, row) => sum + (row.hasStatement ? 0 : row.height), 0)
      if (floors.length) {
        layout.floorHeight = (layout.height - trimHeight) / floors.length
        for (const row of floors) {
          row.height = Math.max(row.height, layout.floorHeight)
        }
      }
    }

    const pieceHeight = floorPieceHeights.get(this.block_)
    if (pieceHeight) {
      const rows = this.rows.filter((row) => Blockly.blockRendering.Types.isInputRow(row))
      if (rows.length) {
        const height = this.rows.reduce((sum, row) => sum + row.height, 0)
        const extra = Math.max(0, pieceHeight - height) / rows.length
        for (const row of rows) row.height += extra
      }
    }
    for (const row of this.rows) {
      if (Blockly.blockRendering.Types.isInputRow(row) && !row.hasStatement) {
        row.align = ALIGN_CENTRE
      }
    }
    super.alignRowElements_()
  }
}

class RectangularRenderer extends Blockly.zelos.Renderer {
  makeConstants_() {
    return new RectangularConstants()
  }

  makeRenderInfo_(block) {
    return new RectangularRenderInfo(this, block)
  }

  makeDrawer_(block, info) {
    return new RectangularDrawer(block, info)
  }

  makePathObject(root, style) {
    return new ContainerPathObject(root, style, this.getConstants())
  }
}

if (!Blockly.registry.hasItem(Blockly.registry.Type.RENDERER, RECTANGULAR_RENDERER)) {
  Blockly.blockRendering.register(RECTANGULAR_RENDERER, RectangularRenderer)
}

const containerTheme = Blockly.Theme.defineTheme(CONTAINER_THEME, {
  name: CONTAINER_THEME,
  base: Blockly.Themes.Zelos,
  fontStyle: { family: 'Inter, system-ui, sans-serif', weight: '700', size: 11 },
  componentStyles: {
    workspaceBackgroundColour: '#f1f6fd',
    flyoutBackgroundColour: '#dbe7f5',
    flyoutOpacity: 1,
  },
})

const CONTAINER_CSS = `
.pb-solid > .blocklyEditableField > rect:not(.blocklyDropdownRect),
.pb-solid > .blocklyEditableText > rect:not(.blocklyDropdownRect) {
  fill: transparent !important;
  stroke: none !important;
}
.pb-solid > .blocklyEditableField > text:not(.blocklyDropdownText),
.pb-solid > .blocklyEditableText > text:not(.blocklyDropdownText) {
  fill: #ffffff !important;
  font-weight: 700;
}

.pb-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(15, 23, 42, 0.18);
}
.pb-popup {
  position: fixed;
  z-index: 1001;
  width: 290px;
  box-sizing: border-box;
  background-color: #e2e8f0;
  background-image: repeating-linear-gradient(90deg, rgba(0,0,0,0.05) 0 3px, transparent 3px 12px);
  border: 3px solid #475569;
  box-shadow: 0 14px 30px rgba(15, 23, 42, 0.38);
  font-family: Inter, system-ui, sans-serif;
  color: #1e293b;
}
.pb-popup::before,
.pb-popup::after {
  content: '';
  position: absolute;
  top: 50%;
  width: 6px;
  height: 30px;
  transform: translateY(-50%);
  background: #cbd5e1;
  border: 1px solid #64748b;
}
.pb-popup::before { left: -7px; }
.pb-popup::after { right: -7px; }
.pb-popup-title {
  margin: 0;
  padding: 8px 12px;
  background: #475569;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.pb-popup-body { padding: 12px; display: grid; gap: 10px; }
.pb-popup label { display: grid; gap: 4px; font-size: 11px; font-weight: 700; color: #334155; }
.pb-popup input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 2px solid #94a3b8;
  background: #ffffff;
  color: #0f172a;
  font: 600 13px Inter, system-ui, sans-serif;
  outline: none;
}
.pb-popup input:focus { border-color: #0ea5e9; }
.pb-popup-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 2px; }
.pb-popup-actions button {
  padding: 7px 12px;
  border: 2px solid #475569;
  background: #f8fafc;
  color: #334155;
  font: 700 12px Inter, system-ui, sans-serif;
  cursor: pointer;
}
.pb-popup-actions button[type='submit'] { background: #0ea5e9; border-color: #0369a1; color: #ffffff; }
.pb-container-backdrop { z-index: 900; }
.pb-workspace-frame { width: 100%; height: 100%; }
.pb-container-popup {
  z-index: 901;
  inset: 50% auto auto 50%;
  transform: translate(-50%, -50%);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  width: min(940px, calc(100vw - 32px));
  height: min(640px, calc(100dvh - 40px));
}
.pb-container-popup .blockly-editor { background: #fafdff; }
.pb-outside-scope > :not([data-id]) { visibility: hidden; pointer-events: none; }
.pb-container-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.pb-container-header h3 { margin: 0; font: inherit; }
.pb-container-header .pb-popup-actions { margin: 0; }
`

const InputField = typeof Blockly.FieldTextInput === 'function' ? Blockly.FieldTextInput : null
const isContainer = (block) => isPiece(block) && block.getInput('DO') !== null

function showContainerScope(workspace, container, drafts) {
  const known = new Set(workspace.getAllBlocks(false).map((block) => block.id))
  let visible = new Set()
  const refresh = () => {
    const blocks = workspace.getAllBlocks(false)
    visible = new Set([container])
    const includeTree = (root) => {
      for (const block of root.getDescendants(false)) {
        visible.add(block)
        drafts.add(block.id)
      }
    }

    for (const input of container.inputList) {
      const child = input.connection?.targetBlock()
      if (child) includeTree(child)
    }
    for (const block of blocks) {
      if (!known.has(block.id) && !block.isInsertionMarker()) drafts.add(block.id)
      known.add(block.id)
      if (!block.getParent() && drafts.has(block.id)) includeTree(block)
    }
    for (const block of blocks) {
      // O Blockly mantém o SVG do filho dentro do grupo do bloco pai.
      block.getSvgRoot().classList.toggle('pb-outside-scope', !visible.has(block))
    }
  }

  const checker = workspace.connectionChecker
  const dragChecks = checker.doDragChecks
  const isInScope = (connection) => {
    const block = connection.getSourceBlock()
    if (block === container) {
      return connection !== block.previousConnection && connection !== block.nextConnection
    }
    return visible.has(block) || !known.has(block.id)
  }
  checker.doDragChecks = function (a, b, distance) {
    return isInScope(a) && isInScope(b) && dragChecks.call(this, a, b, distance)
  }

  const movable = container.isMovable()
  const deletable = container.isDeletable()
  container.setMovable(false)
  container.setDeletable(false)
  refresh()
  const refreshOnChange = (event) => {
    if (event.type === Blockly.Events.BLOCK_CREATE ||
        event.type === Blockly.Events.BLOCK_MOVE ||
        event.type === Blockly.Events.BLOCK_DELETE) refresh()
  }
  workspace.addChangeListener(refreshOnChange)
  return () => {
    workspace.removeChangeListener(refreshOnChange)
    checker.doDragChecks = dragChecks
    if (workspace.getBlockById(container.id)) {
      container.setMovable(movable)
      container.setDeletable(deletable)
    }
    for (const block of workspace.getAllBlocks(false)) {
      block.getSvgRoot().classList.remove('pb-outside-scope')
    }
  }
}

function fitContainerToWorkspace(workspace, container, editor) {
  let active = true
  let scale
  let fittedPieces = new Set()
  const fitPieces = () => {
    const layout = scopedLayouts.get(container)
    if (!layout?.floorHeight) return []

    const height = Math.max(0, layout.floorHeight - FLOOR_CLEARANCE)
    const pieces = new Set()
    const renders = []
    for (const input of container.inputList) {
      for (let piece = input.connection?.targetBlock(); piece; piece = piece.getNextBlock()) {
        if (!isPiece(piece) || piece.isInsertionMarker()) continue
        pieces.add(piece)
        if (floorPieceHeights.get(piece) !== height) {
          floorPieceHeights.set(piece, height)
          renders.push(piece.queueRender())
        }
      }
    }
    for (const piece of fittedPieces) {
      if (pieces.has(piece)) continue
      floorPieceHeights.delete(piece)
      if (workspace.getBlockById(piece.id)) renders.push(piece.queueRender())
    }
    fittedPieces = pieces
    return renders
  }

  const fit = () => {
    Blockly.svgResize(workspace)
    const view = workspace.getMetricsManager().getViewMetrics(true)
    const gutter = SCOPE_GUTTER / workspace.scale
    const width = view.width - 2 * gutter
    const height = view.height - 2 * gutter
    const current = scopedLayouts.get(container)
    if (current?.width === width && current.height === height && scale === workspace.scale) return
    scale = workspace.scale
    const layout = { width, height }
    scopedLayouts.set(container, layout)
    container.queueRender().then(async () => {
      if (!active || scopedLayouts.get(container) !== layout) return
      await Promise.all(fitPieces())
      if (!active || scopedLayouts.get(container) !== layout) return
      const position = container.getRelativeToSurfaceXY()
      workspace.scroll(SCOPE_GUTTER - position.x * scale, SCOPE_GUTTER - position.y * scale)
    })
  }
  const resizeOnChange = (event) => {
    if (event.type === Blockly.Events.VIEWPORT_CHANGE && scale !== workspace.scale) fit()
    if (event.type === Blockly.Events.BLOCK_MOVE || event.type === Blockly.Events.BLOCK_DELETE) fitPieces()
  }
  const observer = new ResizeObserver(fit)
  observer.observe(editor)
  workspace.addChangeListener(resizeOnChange)
  fit()
  return () => {
    active = false
    observer.disconnect()
    workspace.removeChangeListener(resizeOnChange)
    for (const piece of fittedPieces) {
      floorPieceHeights.delete(piece)
      if (workspace.getBlockById(piece.id)) piece.queueRender()
    }
    scopedLayouts.delete(container)
    if (workspace.getBlockById(container.id)) container.queueRender()
  }
}

const BLOCK_TITLES = {
  py_comment: 'Comentário',
  py_input: 'Entrada',
  py_assign: 'Definir variável',
  py_op_assign: 'Atribuição',
  py_variable: 'Variável',
  text_print: 'Imprimir',
  text: 'Texto',
  math_number: 'Número',
  math_arithmetic: 'Operação',
  logic_compare: 'Comparação',
  controls_for: 'Contar com',
  py_num: 'Número',
  py_text: 'Texto',
  py_op_math: 'Operador',
  py_op_compare: 'Comparação',
  py_op_logic: 'Lógica',
  py_paren: 'Parêntese',
  py_return: 'Retornar',
  py_call: 'Chamar função',
  py_call_statement: 'Executar função',
  py_function: 'Função',
  py_if: 'Condição',
  py_while: 'Enquanto',
}
const FIELD_LABELS = { NAME: 'Nome', VALUE: 'Valor', TEXT: 'Texto', PROMPT: 'Pergunta', NUM: 'Número' }
const INPUT_LABELS = { A: 'Valor A', B: 'Valor B', FROM: 'De', TO: 'Até', BY: 'Passo', TEXT: 'Texto' }

function collectFields(block) {
  const items = []
  const push = (source, labels, useInputName) => {
    for (const input of source.inputList) {
      for (const field of input.fieldRow) {
        if (field instanceof InputField && field.isClickable()) {
          const label = (useInputName && INPUT_LABELS[useInputName]) || labels[field.name] || 'Valor'
          items.push({ field, label })
        }
      }
    }
  }
  push(block, FIELD_LABELS, null)
  for (const input of block.inputList) {
    const child = input.connection?.targetBlock()
    if (child && child.isShadow()) push(child, FIELD_LABELS, input.name)
  }
  return items
}

let openFieldEditor = null
let lastOpenAt = 0

if (InputField && !InputField.prototype.__pbPatched) {
  const nativeShowEditor = InputField.prototype.showEditor_
  InputField.prototype.showEditor_ = function (e, quietInput) {
    const block = this.getSourceBlock?.()
    if (openFieldEditor && block && !block.isInFlyout && openFieldEditor(block, this)) return
    nativeShowEditor.call(this, e, quietInput)
  }
  InputField.prototype.__pbPatched = true
}

// Monta uma fileira de peças lado a lado: stack(['py_assign'], ['py_variable', { NAME: 'idade' }], ...)
const stack = (...pieces) => pieces.reduceRight((next, [type, fields]) => ({
  type,
  ...(fields ? { fields } : {}),
  ...(next ? { next: { block: next } } : {}),
}), null)
const row = (...pieces) => ({ kind: 'block', ...stack(...pieces) })
const op = (type, symbol) => ({ kind: 'block', type, fields: { OP: symbol } })
const sampleCondition = () => ({ block: stack(['py_variable', { NAME: 'idade' }], ['py_op_compare', { OP: '>=' }], ['py_num', { NUM: 18 }]) })

const toolbox = { kind: 'categoryToolbox', contents: [
  { kind: 'category', name: 'Básico', colour: '#64748b', contents: [{ kind: 'block', type: 'py_comment' }] },
  { kind: 'category', name: 'Entrada/Saída', colour: '#0ea5e9', contents: [
    row(['text_print'], ['py_text', { TEXT: 'Olá, mundo!' }]),
    { kind: 'block', type: 'py_text' },
    { kind: 'block', type: 'py_input' },
  ] },
  { kind: 'category', name: 'Variáveis', colour: '#8b5cf6', contents: [
    row(['py_assign'], ['py_variable', { NAME: 'idade' }], ['py_op_assign', { OP: '=' }], ['py_num', { NUM: 20 }]),
    { kind: 'block', type: 'py_variable' },
    op('py_op_assign', '='),
  ] },
  { kind: 'category', name: 'Matemática', colour: '#f59e0b', contents: [
    { kind: 'block', type: 'py_num' },
    op('py_op_math', '+'),
    op('py_op_math', '-'),
    op('py_op_math', '*'),
    op('py_op_math', '/'),
    op('py_op_math', '//'),
    op('py_op_math', '%'),
    op('py_op_math', '**'),
    op('py_paren', '('),
    op('py_paren', ')'),
  ] },
  { kind: 'category', name: 'Listas', colour: '#10b981', contents: [
    { kind: 'block', type: 'lists_create_with' },
    { kind: 'block', type: 'lists_getIndex' },
    { kind: 'block', type: 'lists_length' },
  ] },
  { kind: 'category', name: 'Lógica', colour: '#e11d48', contents: [
    op('py_op_compare', '=='),
    op('py_op_compare', '!='),
    op('py_op_compare', '<'),
    op('py_op_compare', '>'),
    op('py_op_compare', '<='),
    op('py_op_compare', '>='),
    op('py_op_logic', 'and'),
    op('py_op_logic', 'or'),
    op('py_op_logic', 'not'),
  ] },
  { kind: 'category', name: 'Condições', colour: '#ec4899', contents: [
    { kind: 'block', type: 'py_if', collapsed: true, inputs: { COND: sampleCondition() } },
  ] },
  { kind: 'category', name: 'Repetição', colour: '#14b8a6', contents: [
    { kind: 'block', type: 'py_while', collapsed: true, inputs: { COND: sampleCondition() } },
    { kind: 'block', type: 'controls_for', collapsed: true },
  ] },
  { kind: 'category', name: 'Funções', colour: '#6366f1', contents: [
    { kind: 'block', type: 'py_function', collapsed: true },
    { kind: 'block', type: 'py_return' },
    { kind: 'block', type: 'py_call' },
    { kind: 'block', type: 'py_call_statement' },
  ] },
] }

const TOOLBOX_CATEGORY_MODULES = {
  'Básico': 1,
  'Variáveis': 1,
  'Entrada/Saída': 2,
  'Matemática': 3,
  'Listas': 4,
  'Lógica': 5,
  'Condições': 5,
  'Repetição': 6,
  'Funções': 7,
}

function getToolboxForModule(moduleNumber) {
  if (!moduleNumber) return toolbox
  return {
    ...toolbox,
    contents: toolbox.contents.filter((category) => TOOLBOX_CATEGORY_MODULES[category.name] <= moduleNumber),
  }
}

const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/'
let pyodidePromise = null

function loadPyodideOnce() {
  if (!pyodidePromise) {
    pyodidePromise = new Promise((resolve, reject) => {
      const start = () => window.loadPyodide({ indexURL: PYODIDE_URL }).then(resolve, reject)
      if (window.loadPyodide) return start()
      const script = document.createElement('script')
      script.src = `${PYODIDE_URL}pyodide.js`
      script.onload = start
      script.onerror = () => reject(new Error('Não foi possível baixar o Pyodide. Verifique a conexão com a internet.'))
      document.head.appendChild(script)
    }).catch((error) => {
      pyodidePromise = null
      throw error
    })
  }
  return pyodidePromise
}

const PYODIDE_SETUP = `
import builtins
def _pb_input(prompt=''):
    answer = __pb_prompt(str(prompt))
    print(str(prompt) + answer)
    return answer
builtins.input = _pb_input
`

function FieldPopup({ editor, onChange, onCommit, onCancel }) {
  const focusRef = useRef(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      focusRef.current?.focus()
      focusRef.current?.select()
    }, 30)
    return () => clearTimeout(timer)
  }, [])

  const submit = (event) => {
    event.preventDefault()
    onCommit()
  }

  return (
    <>
      <div className="pb-backdrop" onMouseDown={onCancel} />
      <form
        className="pb-popup"
        style={{ left: editor.left, top: editor.top }}
        onSubmit={submit}
        onKeyDown={(event) => { if (event.key === 'Escape') onCancel() }}
        role="dialog"
        aria-label={`Preencher ${editor.title}`}
      >
        <h3 className="pb-popup-title">▣ {editor.title}</h3>
        <div className="pb-popup-body">
          {editor.items.map((item, index) => (
            <label key={index}>
              {item.label}
              <input
                ref={index === editor.focus ? focusRef : null}
                value={item.value}
                onChange={(event) => onChange(index, event.target.value)}
              />
            </label>
          ))}
          <div className="pb-popup-actions">
            <button type="button" onClick={onCancel}>Cancelar</button>
            <button type="submit">Guardar</button>
          </div>
        </div>
      </form>
    </>
  )
}

function Montar({ onBack, module }) {
  const moduleNumber = module?.number
  const editorRef = useRef(null)
  const workspaceRef = useRef(null)
  const containerCloseRef = useRef(null)
  const workspaceScrollRef = useRef(null)
  const moduleIntroButtonRef = useRef(null)
  const [code, setCode] = useState('# Arraste blocos para começar\n')
  const [consoleText, setConsoleText] = useState('')
  const [hasBlocks, setHasBlocks] = useState(false)
  const [popup, setPopup] = useState(null)
  const [containerPath, setContainerPath] = useState([])
  const [running, setRunning] = useState(false)
  const [showModuleIntro, setShowModuleIntro] = useState(moduleNumber === 1)
  const [showModuleTask, setShowModuleTask] = useState(false)
  const activeContainer = containerPath.at(-1)

  const closeContainer = (all = false) => {
    const closing = all ? containerPath : containerPath.slice(-1)
    for (const { id } of closing.toReversed()) {
      const block = workspaceRef.current?.getBlockById(id)
      block?.setCollapsed(true)
      block?.queueRender()
    }
    setContainerPath(all ? [] : containerPath.slice(0, -1))
  }

  useEffect(() => {
    const workspace = workspaceRef.current
    if (!workspace) return
    Blockly.svgResize(workspace)
    const container = activeContainer && workspace.getBlockById(activeContainer.id)
    if (!container) {
      const scroll = workspaceScrollRef.current
      if (scroll) workspace.scroll(scroll.x, scroll.y)
      workspaceScrollRef.current = null
      return
    }
    const restoreScope = showContainerScope(workspace, container, activeContainer.drafts)
    const restoreSize = fitContainerToWorkspace(workspace, container, editorRef.current)
    containerCloseRef.current?.focus()
    return () => {
      restoreSize()
      restoreScope()
    }
  }, [activeContainer])

  useEffect(() => {
    setShowModuleIntro(moduleNumber === 1)
  }, [moduleNumber])

  useEffect(() => {
    if (!showModuleIntro) return undefined
    moduleIntroButtonRef.current?.focus()
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setShowModuleIntro(false)
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [showModuleIntro])

  useEffect(() => {
    registerPythonBlocks()
    const workspace = Blockly.inject(editorRef.current, {
      toolbox: getToolboxForModule(moduleNumber),
      renderer: RECTANGULAR_RENDERER,
      theme: containerTheme,
      media: `${import.meta.env.BASE_URL}blockly-media/`,
      trashcan: true,
      grid: { spacing: 20, length: 3, colour: '#d7e4f6', snap: true },
      zoom: { controls: true, wheel: true, startScale: 0.9, maxScale: 1.35, minScale: 0.55 },
    })
    workspaceRef.current = workspace

    const openEditor = (block, clickedField) => {
      const host = block.isShadow() && block.getParent() ? block.getParent() : block
      const items = collectFields(host)
      if (!items.length) return false

      const rect = host.getSvgRoot().getBoundingClientRect()
      const popupWidth = 290
      const popupHeight = 120 + items.length * 62
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - popupWidth - 16))
      const top = Math.max(8, Math.min(rect.bottom + 10, window.innerHeight - popupHeight - 8))

      lastOpenAt = Date.now()
      setPopup({
        title: BLOCK_TITLES[host.type] ?? 'Peça',
        left,
        top,
        focus: Math.max(0, items.findIndex((item) => item.field === clickedField)),
        items: items.map(({ field, label }) => ({ field, label, value: String(field.getValue() ?? '') })),
        openedAt: lastOpenAt,
      })
      return true
    }
    openFieldEditor = openEditor

    const updateCode = () => {
      setCode(pythonGenerator.workspaceToCode(workspace).trim() || '# Arraste blocos para começar')
      setHasBlocks(workspace.getAllBlocks(false).length > 0)
    }
    workspace.addChangeListener(updateCode)

    workspace.addChangeListener((event) => {
      if (event.type === Blockly.Events.BLOCK_DELETE) {
        setContainerPath((path) => {
          const deleted = path.findIndex(({ id }) => event.ids?.includes(id))
          return deleted < 0 ? path : path.slice(0, deleted)
        })
      }
      if (event.type === Blockly.Events.BLOCK_CREATE) {
        Blockly.Events.disable()
        try {
          for (const id of event.ids ?? []) {
            const block = workspace.getBlockById(id)
            if (block && isContainer(block) && !block.isCollapsed()) {
              block.setCollapsed(true)
              block.queueRender()
            }
          }
        } finally {
          Blockly.Events.enable()
        }
        return
      }
      if (event.type !== Blockly.Events.CLICK || event.targetType !== 'block' || !event.blockId) return
      const block = workspace.getBlockById(event.blockId)
      if (!block || block.isInFlyout) return
      setTimeout(() => {
        if (Date.now() - lastOpenAt < 250) return
        if (Blockly.DropDownDiv?.isVisible?.()) return
        if (isContainer(block)) {
          if (!block.isCollapsed()) return
          workspaceScrollRef.current ??= { x: workspace.scrollX, y: workspace.scrollY }
          block.setCollapsed(false)
          block.queueRender()
          setContainerPath((path) => [...path, { id: block.id, title: BLOCK_TITLES[block.type], drafts: new Set() }])
          return
        }
        openEditor(block, null)
      }, 0)
    })

    const resize = () => Blockly.svgResize(workspace)
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('resize', resize)
      openFieldEditor = null
      workspace.dispose()
      workspaceRef.current = null
    }
  }, [moduleNumber])

  const changePopupValue = (index, value) => {
    setPopup((current) => current && {
      ...current,
      items: current.items.map((item, i) => (i === index ? { ...item, value } : item)),
    })
  }

  const commitPopup = () => {
    if (popup) {
      for (const { field, value } of popup.items) {
        if (value !== String(field.getValue() ?? '')) field.setValue(value)
      }
    }
    setPopup(null)
  }

  const clearWorkspace = () => { workspaceRef.current?.clear(); setConsoleText('') }
  const saveWorkspace = () => {
    const workspace = workspaceRef.current
    if (!workspace) return

    let workspaceSaved = false
    try {
      localStorage.setItem('pyblocks-workspace', JSON.stringify(Blockly.serialization.workspaces.save(workspace)))
      workspaceSaved = true
    } catch {
      // O download deve continuar mesmo se o navegador bloquear o armazenamento local.
    }

    const generatedCode = pythonGenerator.workspaceToCode(workspace).trim() || '# Arraste blocos para começar'
    const file = new Blob([`${generatedCode}\n`], { type: 'text/x-python;charset=utf-8' })
    const downloadUrl = URL.createObjectURL(file)
    const downloadLink = document.createElement('a')
    downloadLink.href = downloadUrl
    downloadLink.download = moduleNumber ? `modulo-${moduleNumber}.py` : 'programa.py'
    document.body.appendChild(downloadLink)
    downloadLink.click()
    downloadLink.remove()
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000)

    const filename = downloadLink.download
    setConsoleText(workspaceSaved
      ? `✓ ${filename} baixado. Workspace salvo neste navegador.`
      : `✓ ${filename} baixado. O workspace não pôde ser salvo neste navegador.`)
  }
  const runProgram = async () => {
    if (running) return
    setRunning(true)
    setConsoleText('> Carregando o Python (Pyodide)...\n(na primeira vez pode levar alguns segundos)')
    let namespace = null
    try {
      const pyodide = await loadPyodideOnce()
      let output = ''
      pyodide.setStdout({ batched: (text) => { output += `${text}\n` } })
      pyodide.setStderr({ batched: (text) => { output += `${text}\n` } })
      pyodide.globals.set('__pb_prompt', (question) => window.prompt(question) ?? '')
      await pyodide.runPythonAsync(PYODIDE_SETUP)

      namespace = pyodide.globals.get('dict')()
      await pyodide.runPythonAsync(code, { globals: namespace })
      setConsoleText(`> Executando programa...\n\n${output || '(o programa não imprimiu nada)'}\n✓ Programa finalizado`)
    } catch (error) {
      const lines = String(error?.message ?? error).trim().split('\n')
      setConsoleText(`> Executando programa...\n\n✗ Erro:\n${lines.slice(-4).join('\n')}`)
    } finally {
      namespace?.destroy?.()
      setRunning(false)
    }
  }
  return (
    <section className={module ? 'pyblocks-page pyblocks-module-page' : 'pyblocks-page'}>
      <style>{CONTAINER_CSS}</style>
      <header className="pyblocks-topbar" inert={Boolean(activeContainer)}>
        <button type="button" className="back-button app-back-button pyblocks-back" onClick={onBack} aria-label="Voltar">←</button>
        <div className="pyblocks-topbar-title">
          <h1>{module?.title ?? 'Montagem'}</h1>
          {module && <button type="button" className="pyblocks-task-button" onClick={() => setShowModuleTask(true)} aria-label={`Ver tarefa do módulo ${module.number}`} title="Ver tarefa">?</button>}
        </div>
      </header>
      {moduleNumber === 1 && showModuleIntro && (
        <div className="module-intro-backdrop">
          <section className="module-intro-dialog" role="dialog" aria-modal="true" aria-labelledby="module-intro-title" aria-describedby="module-intro-description">
            <button type="button" className="module-intro-close" onClick={() => setShowModuleIntro(false)} aria-label="Fechar instruções">×</button>
            <span className="module-intro-kicker">Primeiros passos · Módulo 1</span>
            <h2 id="module-intro-title">Como usar os blocos</h2>
            <p id="module-intro-description">Monte seu programa conectando peças no espaço de trabalho.</p>
            <ol className="module-intro-instructions">
              <li><strong>Escolha</strong><span>Abra uma categoria à esquerda e arraste um bloco para a área de trabalho.</span></li>
              <li><strong>Encaixe</strong><span>Aproxime os conectores de outro bloco até as peças se unirem.</span></li>
              <li><strong>Edite</strong><span>Clique em um bloco para preencher os campos, como o nome ou o valor de uma variável.</span></li>
              <li><strong>Remova</strong><span>Arraste um bloco para a lixeira no canto inferior da área de trabalho.</span></li>
            </ol>
            <button ref={moduleIntroButtonRef} type="button" className="module-intro-start" onClick={() => setShowModuleIntro(false)}>Começar</button>
          </section>
        </div>
      )}
      {module && showModuleTask && (
        <div className="module-task-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowModuleTask(false) }}>
          <section className="module-task-dialog" role="dialog" aria-modal="true" aria-labelledby="module-task-title">
            <button type="button" className="module-intro-close" onClick={() => setShowModuleTask(false)} aria-label="Fechar tarefa">×</button>
            <span className="module-task-kicker">Tarefa · Módulo {module.number}</span>
            <h2 id="module-task-title">{module.title}</h2>
            <p className="module-task-description">{module.description}</p>
            <ol className="module-lesson-steps">
              {module.steps.map((step) => (
                <li key={step.title}>
                  <strong>{step.title}</strong>
                  <p>{step.description}</p>
                  <code>{step.example}</code>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
      <main className="pyblocks-main">
        <section className="pyblocks-workspace">
          {activeContainer && <div className="pb-backdrop pb-container-backdrop" onMouseDown={() => closeContainer(true)} />}
          <div
            className={activeContainer ? 'pb-workspace-frame pb-popup pb-container-popup' : 'pb-workspace-frame'}
            role={activeContainer ? 'dialog' : undefined}
            aria-modal={activeContainer ? true : undefined}
            aria-labelledby={activeContainer ? 'pb-container-title' : undefined}
            onKeyDown={(event) => {
              if (activeContainer && !popup && event.key === 'Escape') closeContainer()
            }}
          >
            {activeContainer ? (
              <header className="pb-popup-title pb-container-header">
                <h3 id="pb-container-title">▣ {activeContainer.title}</h3>
                <div className="pb-popup-actions">
                  {containerPath.length > 1 && <button type="button" onClick={() => closeContainer()}>Voltar</button>}
                  <button ref={containerCloseRef} type="button" onClick={() => closeContainer(true)}>Fechar</button>
                </div>
              </header>
            ) : null}
            <div ref={editorRef} className="blockly-editor" aria-label="Workspace de blocos" />
          </div>{!hasBlocks && <div className="pyblocks-empty-state" aria-hidden="true"><span>▣</span><strong>Arraste os blocos para começar</strong><p>Monte seu programa usando as categorias à esquerda.</p></div>}
        </section>
        <section className="pyblocks-code" inert={Boolean(activeContainer)}><div className="pyblocks-panel-heading"><h2><span aria-hidden="true">⌘</span> Python</h2><nav className="pyblocks-actions pyblocks-actions-header" aria-label="Ações do editor"><button type="button" onClick={clearWorkspace}>↻ Limpar</button><button type="button" onClick={saveWorkspace}>💾 Salvar</button><button type="button" className="pyblocks-run" onClick={runProgram} disabled={running}>{running ? '⏳ Executando...' : '▶ Executar'}</button></nav></div><pre>{code.split('\n').map((line, index) => <code key={`${index}-${line}`}><span>{index + 1}</span>{line || ' '}</code>)}</pre></section>
      </main>
      <section className="pyblocks-console" inert={Boolean(activeContainer)}><span className="pyblocks-status">Pronto</span><pre aria-label="Console">{consoleText}</pre><nav aria-label="Ações do editor"><div className="pyblocks-actions pyblocks-actions-footer" aria-label="Ações do editor"><button type="button" onClick={clearWorkspace}>↻ Limpar</button><button type="button" onClick={saveWorkspace}>💾 Salvar</button><button type="button" className="pyblocks-run" onClick={runProgram} disabled={running}>{running ? '⏳ Executando...' : '▶ Executar'}</button></div></nav></section>
      {popup && (
        <FieldPopup
          key={popup.openedAt}
          editor={popup}
          onChange={changePopupValue}
          onCommit={commitPopup}
          onCancel={() => setPopup(null)}
        />
      )}
    </section>
  )
}

export default Montar
