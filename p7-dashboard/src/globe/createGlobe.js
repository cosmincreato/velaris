import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { latLonToVector3 } from '../data/geoSites.js'
import { segmentKey } from '../lib/topologyLayout.js'
import { createEarth } from './earth.js'
import { createEuSpaceOverlay } from './euSpace.js'
import { createModels } from './models.js'
import { createProgrammeSatellites } from './programmeSatellites.js'
import { disposeLinks, drawOrbits, layOutNetwork, makeLinks, styleLinks } from './network.js'
import { createLabels, pickNetwork, projectVisible } from './overlay.js'

const FOV = 36
const EMPTY = []
const NORTH = new THREE.Vector3(0, 1, 0)
const DEFAULT_DIRECTION = latLonToVector3(31, 11, 1, new THREE.Vector3())
const asText = (value) => typeof value === 'string' && value ? value.replaceAll('_', ' ') : null

const TRAVEL_HOPS_PER_SECOND = 2.4

export function createGlobe(surface, labelLayer) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' })
  renderer.setClearColor('#080d17')
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  const { domElement: canvas } = renderer
  surface.append(canvas)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.025, 80)
  camera.position.copy(DEFAULT_DIRECTION).multiplyScalar(5.5)
  const controls = new OrbitControls(camera, canvas)
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  controls.enableDamping = !reducedMotion.matches
  controls.dampingFactor = 0.12
  controls.enablePan = false
  controls.rotateSpeed = 0.7
  controls.zoomSpeed = 0.66
  controls.minPolarAngle = 0.07
  controls.maxPolarAngle = Math.PI - 0.07
  controls.update()

  let running = true
  let frameRequest = 0
  const requestDraw = () => {
    if (running && !frameRequest && !document.hidden) frameRequest = requestAnimationFrame(draw)
  }
  const cameraChanged = () => {
    projectionDirty = true
    requestDraw()
  }
  const earth = createEarth(scene, renderer.capabilities.getMaxAnisotropy(), requestDraw)
  const models = createModels(scene)
  const euSpace = createEuSpaceOverlay(scene)
  const programmes = createProgrammeSatellites(scene)
  const labels = createLabels(labelLayer)
  const orbitMaterial = new THREE.LineBasicMaterial({ color: '#687e9d', transparent: true, opacity: 0.22, depthWrite: false })
  const outlineMaterial = new LineMaterial({ color: '#529dff', linewidth: 5.2, transparent: true, opacity: 0.76, depthWrite: false, alphaToCoverage: true })
  const packet = new THREE.Mesh(
    new THREE.SphereGeometry(0.019, 12, 8), new THREE.MeshBasicMaterial({ color: '#b6dbff' }),
  )
  // Soft halo so a travelling test packet stays visible against the Earth texture.
  const packetHalo = new THREE.Mesh(
    new THREE.SphereGeometry(0.042, 16, 12),
    new THREE.MeshBasicMaterial({ color: '#ff8a5c', transparent: true, opacity: 0.35, depthWrite: false }),
  )
  packet.add(packetHalo)
  packet.visible = false
  scene.add(packet)
  const rings = new THREE.Group()
  const ringGeometry = new THREE.RingGeometry(0.067, 0.075, 36)
  const ringMaterial = new THREE.MeshBasicMaterial({ color: '#8bc4ff', transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide })
  for (let index = 0; index < 3; index += 1) {
    const ring = new THREE.Mesh(ringGeometry, ringMaterial)
    ring.visible = false
    ring.renderOrder = 8
    rings.add(ring)
  }
  scene.add(rings)

  let orbits = new THREE.Group()
  let outline = null
  let records = new Map()
  let edges = new Map()
  let options = {}
  let toggles = { grid: false, orbits: true, labels: true, modelSlots: false }
  let path = EMPTY
  let layoutKey = ''
  let related = new Set()
  let animated = []
  let projectedNodes = new Map()
  let projectedEdges = new Map()
  let projectedProgrammes = new Map()
  let hovered = null
  let pointer = null
  let drag = null
  let width = 1
  let height = 1
  let defaultDistance = 0
  let cameraMotion = null
  let modelScale = 0
  let projectionDirty = true
  let labelsDirty = true
  const worldPoint = new THREE.Vector3()
  const targetDirection = new THREE.Vector3()
  const rotation = new THREE.Quaternion()
  const travel = new THREE.Quaternion()
  const identity = new THREE.Quaternion()

  function resize() {
    if (surface.clientWidth <= 1 || surface.clientHeight <= 1) return
    width = surface.clientWidth
    height = surface.clientHeight
    const halfVertical = THREE.MathUtils.degToRad(FOV / 2)
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * width / height)
    const zoom = defaultDistance ? camera.position.length() / defaultDistance : 1
    defaultDistance = 1.59 / Math.sin(Math.min(halfVertical, halfHorizontal))
    controls.minDistance = Math.max(2.25, defaultDistance * 0.57)
    controls.maxDistance = defaultDistance * 1.4
    camera.position.setLength(THREE.MathUtils.clamp(defaultDistance * zoom, controls.minDistance, controls.maxDistance))
    if (cameraMotion) cameraMotion = null
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    projectionDirty = true
    requestDraw()
  }

  function moveCamera(direction, distance) {
    const destination = THREE.MathUtils.clamp(distance, controls.minDistance, controls.maxDistance)
    const from = camera.position.clone().normalize()
    if (reducedMotion.matches) {
      camera.position.copy(direction).setLength(destination)
      controls.update()
      requestDraw()
      return
    }
    rotation.setFromUnitVectors(from, direction)
    cameraMotion = { from, origin: camera.position.length(), destination, start: performance.now() }
    requestDraw()
  }

  function updateCamera(now) {
    if (!cameraMotion) return
    const { from, origin, destination, start } = cameraMotion
    const fraction = THREE.MathUtils.clamp((now - start) / 290, 0, 1)
    const ease = fraction * fraction * (3 - fraction * 2)
    travel.copy(identity).slerp(rotation, ease)
    camera.position.copy(from).applyQuaternion(travel).setLength(THREE.MathUtils.lerp(origin, destination, ease))
    if (fraction === 1) cameraMotion = null
  }

  function focus() {
    const programme = programmes.items.get(options.selectedProgramme)
    if (programme) {
      targetDirection.copy(programme.definition.position).normalize()
      moveCamera(targetDirection, Math.min(camera.position.length(), defaultDistance * 0.87))
      return
    }
    const link = edges.get(options.selectedLink)
    const node = records.get(options.selectedId)
    if (link) link.curve.getPoint(0.5, targetDirection)
    else if (node) targetDirection.copy(node.position)
    else return
    targetDirection.normalize()
    moveCamera(targetDirection, Math.min(camera.position.length(), defaultDistance * 0.87))
  }

  function zoom(factor) {
    moveCamera(camera.position.clone().normalize(), (cameraMotion?.destination || camera.position.length()) * factor)
  }

  function reset() {
    moveCamera(DEFAULT_DIRECTION, defaultDistance)
  }

  function removeOrbits() {
    for (const orbit of orbits.children) orbit.geometry.dispose()
    orbits.removeFromParent()
  }

  function rebuild(nodes, links) {
    outline?.removeFromParent()
    outline = null
    disposeLinks(edges)
    removeOrbits()
    labels.clear()
    records = layOutNetwork(nodes, links, toggles.modelSlots)
    edges = makeLinks(links, records, scene)
    orbits = drawOrbits(records, orbitMaterial)
    orbits.visible = toggles.orbits
    scene.add(orbits)
    models.rebuild([...records.values()])
    projectionDirty = true
  }

  function style() {
    const result = styleLinks(edges, records, path, options, hovered?.kind === 'link' ? hovered.id : null)
    related = result.related
    animated = result.animated
    const selected = edges.get(options.selectedLink)
    if (outline?.geometry !== selected?.line.geometry) {
      outline?.removeFromParent()
      outline = null
      if (selected) {
        outline = new Line2(selected.line.geometry, outlineMaterial)
        outline.renderOrder = 6
        scene.add(outline)
      }
    }
    if (selected) {
      const source = selected.line.material
      if (outlineMaterial.dashed !== source.dashed) outlineMaterial.dashed = source.dashed
      outlineMaterial.dashSize = source.dashSize
      outlineMaterial.gapSize = source.gapSize
    }
    modelScale = 0
    labelsDirty = true
    for (const [key, projected] of projectedEdges) projected.priority = edges.get(key)?.priority ?? 0
  }

  function update(next) {
    const previous = options
    options = next
    if (previous.overlays !== next.overlays) euSpace.update(next.overlays)
    const nodes = options.nodes || EMPTY
    const links = options.links || EMPTY
    path = options.path || EMPTY
    const networkChanged = previous.nodes !== next.nodes || previous.links !== next.links
    if (networkChanged) {
      const key = JSON.stringify([nodes.map((n) => [n.id, n.kind, n.type, n.name, n.detail, n.role, n.modelPosition]), links])
      if (layoutKey !== key) {
        layoutKey = key
        rebuild(nodes, links)
      } else {
        for (const node of nodes) records.get(node.id).node = node
      }
    }
    if (networkChanged || previous.selectedId !== next.selectedId || previous.selectedLink !== next.selectedLink
      || previous.affectedId !== next.affectedId || previous.linkTones !== next.linkTones || previous.path !== next.path) style()
    if (previous.nodeDetails !== next.nodeDetails) labelsDirty = true
    if (previous.selectedProgramme !== next.selectedProgramme) {
      projectionDirty = true
      labelsDirty = true
    }
    if (Boolean(previous.onSelectLink) !== Boolean(next.onSelectLink)) projectionDirty = true
    requestDraw()
  }

  function setToggles(next) {
    const modelSlotsChanged = toggles.modelSlots !== next.modelSlots
    toggles = next
    if (modelSlotsChanged) {
      rebuild(options.nodes || EMPTY, options.links || EMPTY)
      style()
    }
    earth.grid.visible = toggles.grid
    orbits.visible = toggles.orbits
    programmes.setOrbitsVisible(toggles.orbits !== false)
    euSpace.setVisible(toggles.galileo !== false, toggles.copernicus !== false)
    labelsDirty = true
    requestDraw()
  }

  function pickProgramme(x, y) {
    let best = null
    for (const [id, point] of projectedProgrammes) {
      const distance = Math.hypot(point.x - x, point.y - y)
      if (distance <= point.radius && (!best || distance < best.distance)) best = { id, distance }
    }
    return best?.id || null
  }

  function updateProjection(scale) {
    projectedNodes = new Map()
    for (const [id, { position, kind, exactGeo }] of records) {
      const point = projectVisible(position, camera, width, height)
      if (!point) continue
      const radius = kind === 'satellite' ? (exactGeo ? 0.12 : 0.156) : 0.038
      const apparent = radius * scale * camera.zoom / (camera.position.distanceTo(position) * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) * height / 2
      projectedNodes.set(id, { ...point, radius: THREE.MathUtils.clamp(apparent + 4, 11, 28) })
    }
    projectedEdges = new Map()
    if (options.onSelectLink) {
      for (const edge of edges.values()) {
        projectedEdges.set(edge.key, { priority: edge.priority, points: edge.points.map((point) => projectVisible(point, camera, width, height)) })
      }
    }
    projectedProgrammes = new Map()
    for (const [id, { definition }] of programmes.items) {
      const point = projectVisible(definition.position, camera, width, height)
      if (point) projectedProgrammes.set(id, { ...point, radius: 26 })
    }
  }

  function updateLabels() {
    const selectedEdge = edges.get(options.selectedLink)
    const shown = []
    if (selectedEdge) {
      const points = projectedEdges.get(selectedEdge.key)?.points || []
      const point = points[Math.floor(points.length / 2)] || points.findLast(Boolean)
      const a = records.get(selectedEdge.from)?.node
      const b = records.get(selectedEdge.to)?.node
      const name = (node, fallback) => node?.address || node?.name || fallback
      shown.push({ id: selectedEdge.key, point, link: true, text: `${name(a, selectedEdge.from)} ↔ ${name(b, selectedEdge.to)}`, emphasis: true, priority: 7 })
    }
    for (const [id, point] of projectedNodes) {
      const { kind, node } = records.get(id)
      const isHovered = hovered?.kind === 'node' && hovered.id === id
      const selected = options.selectedId === id
      const affected = options.affectedId === id || node.isolated
      const endpoint = related.has(id)
      const selectedEndpoint = selectedEdge && (id === selectedEdge.from || id === selectedEdge.to)
      const priority = isHovered ? 11 : selected ? 10 : affected ? 9 : selectedEndpoint ? 8 : endpoint ? 5 : path.includes(id) ? 4 : kind === 'satellite' ? 2 : 0
      if (priority < 5 && (!toggles.labels || (!priority && camera.position.length() > defaultDistance * 0.81))) continue
      const details = options.nodeDetails?.get(id)
      const display = node.name || id
      const text = isHovered
        ? [display, [asText(details?.type || node.role || kind), asText(details?.status || node.status)].filter(Boolean).join(' · '), asText(details?.security)].filter(Boolean).join('\n')
        : display
      shown.push({ id, point, text, priority, hover: isHovered, emphasis: isHovered || selected || endpoint, alert: affected, offset: Math.max(point.radius, 12) })
    }
    for (const [id, point] of projectedProgrammes) {
      const item = programmes.items.get(id)
      const selected = options.selectedProgramme === id
      shown.push({
        id: `programme:${id}`, point, text: `${item.definition.name} · ${item.definition.badge}`,
        priority: selected ? 13 : 8, emphasis: selected, accent: item.definition.accent, offset: 22,
      })
    }
    shown.sort((a, b) => b.priority - a.priority)
    labels.update(shown.slice(0, width < 460 ? 6 : 10), [...projectedNodes.values()], width, height)
  }

  function updateRings() {
    const selectedEdge = edges.get(options.selectedLink)
    const ids = new Set(selectedEdge ? [selectedEdge.from, selectedEdge.to] : [])
    if (options.selectedId) ids.add(options.selectedId)
    let index = 0
    for (const id of ids) {
      const record = records.get(id)
      if (!record || !projectedNodes.has(id)) continue
      const ring = rings.children[index]
      index += 1
      ring.position.copy(record.position)
      ring.quaternion.copy(camera.quaternion)
      ring.userData.baseScale = record.kind === 'satellite' ? 1.8 : 0.77
      ring.scale.setScalar(ring.userData.baseScale)
      ring.visible = true
    }
    for (; index < rings.children.length; index += 1) rings.children[index].visible = false
  }

  // options.travel: while a test runs on the selected connection, loop the packet along `path`
  // (satellite -> gateway -> terminal -> client). options.packet keeps its explicit replay behaviour.
  function updatePacket(now) {
    let replay = options.packet
    if (!replay && options.travel && path.length > 1) {
      const hops = path.length - 1
      const position = (now / 1000) * TRAVEL_HOPS_PER_SECOND % hops
      replay = { edge: Math.floor(position), progress: position - Math.floor(position) }
    }
    const a = replay && path[replay.edge]
    const b = replay && path[replay.edge + 1]
    const forward = a && b && edges.get(segmentKey(a, b))
    const edge = forward || (a && b && edges.get(segmentKey(b, a)))
    packet.visible = Boolean(edge) && !reducedMotion.matches
    if (packet.visible) {
      const progress = THREE.MathUtils.clamp(replay.progress, 0, 1)
      edge.curve.getPoint(forward ? progress : 1 - progress, worldPoint)
      packet.position.copy(worldPoint)
    }
  }

  function draw(now) {
    frameRequest = 0
    updateCamera(now)
    const moved = controls.update()
    camera.updateMatrixWorld()
    const viewportScale = Math.min(width, height) < 450 ? 1.25 : 1
    const scale = Math.round(viewportScale * THREE.MathUtils.clamp(camera.position.length() / defaultDistance, 0.88, 1.22) * 10) / 10
    if (moved || projectionDirty || scale !== modelScale) {
      models.update(scale, options.selectedId, options.affectedId, related, camera.position, scale === modelScale)
      modelScale = scale
    }
    programmes.update(camera, options.selectedProgramme)
    if (moved || projectionDirty) {
      updateProjection(scale)
      labelsDirty = true
      projectionDirty = false
    }
    if (pointer && !drag) {
      const programme = pickProgramme(pointer.x, pointer.y)
      if (programme) {
        if (hovered) updateHover(null)
        canvas.style.cursor = 'pointer'
      } else {
        updateHover(pickNetwork(pointer.x, pointer.y, projectedNodes, projectedEdges))
      }
    }
    if (labelsDirty) {
      updateLabels()
      updateRings()
      labelsDirty = false
    }
    updatePacket(now)
    if (options.travel && !reducedMotion.matches) {
      const pulse = 1 + Math.sin(now / 180) * 0.22
      for (const ring of rings.children) if (ring.visible) ring.scale.setScalar(ring.userData.baseScale * pulse)
    }
    const drift = reducedMotion.matches ? 0 : -now * 0.00010
    for (const material of animated) material.dashOffset = drift
    if (outline) outlineMaterial.dashOffset = edges.get(options.selectedLink)?.line.material.dashOffset || 0
    renderer.render(scene, camera)
    if (moved || cameraMotion || ((animated.length || options.travel) && !reducedMotion.matches)) requestDraw()
  }

  function updateHover(item) {
    if (hovered?.id === item?.id && hovered?.kind === item?.kind) return
    const previousNode = hovered?.kind === 'node' ? hovered.id : null
    const previousLink = hovered?.kind === 'link' ? hovered.id : null
    hovered = item
    const nextNode = hovered?.kind === 'node' ? hovered.id : null
    if (nextNode !== previousNode) options.onHoverNode?.(nextNode)
    canvas.style.cursor = hovered ? 'pointer' : 'grab'
    if (previousLink !== (hovered?.kind === 'link' ? hovered.id : null)) style()
    labelsDirty = true
    requestDraw()
  }

  function coordinates(event) {
    const rect = canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function pointerDown(event) {
    if (!event.isPrimary || event.button !== 0) {
      drag = null
      return
    }
    drag = { ...coordinates(event), id: event.pointerId }
    cameraMotion = null
  }

  function pointerUp(event) {
    if (event.pointerId !== drag?.id) return
    const point = coordinates(event)
    const click = Math.hypot(point.x - drag.x, point.y - drag.y) < 6
    drag = null
    if (!click) return
    const programme = pickProgramme(point.x, point.y)
    if (programme) {
      options.onSelectProgramme?.(programme)
      return
    }
    const item = pickNetwork(point.x, point.y, projectedNodes, projectedEdges)
    if (item?.kind === 'node') options.onSelect?.(item.id)
    else if (item?.kind === 'link') options.onSelectLink?.(item.id)
  }

  function pointerMove(event) {
    pointer = coordinates(event)
    if (drag && Math.hypot(pointer.x - drag.x, pointer.y - drag.y) >= 6) {
      drag = null
      updateHover(null)
    }
    if (!drag && event.pointerType !== 'touch') requestDraw()
  }

  function pointerClear() {
    drag = null
    pointer = null
    updateHover(null)
  }

  function onKeyDown(event) {
    if (event.key === 'Home') reset()
    else if (event.key === '+' || event.key === '=') zoom(0.85)
    else if (event.key === '-') zoom(1.17)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      moveCamera(camera.position.clone().normalize().applyAxisAngle(NORTH, event.key === 'ArrowLeft' ? 0.19 : -0.19), camera.position.length())
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const angle = new THREE.Spherical().setFromVector3(camera.position)
      angle.radius = 1
      angle.phi += event.key === 'ArrowUp' ? -0.17 : 0.17
      moveCamera(new THREE.Vector3().setFromSpherical(angle.makeSafe()), camera.position.length())
    } else return
    event.preventDefault()
  }

  function visibility() {
    if (document.hidden && frameRequest) {
      cancelAnimationFrame(frameRequest)
      frameRequest = 0
    } else requestDraw()
  }

  function motionPreference() {
    controls.enableDamping = !reducedMotion.matches
    if (reducedMotion.matches && cameraMotion) {
      camera.position.copy(cameraMotion.from).applyQuaternion(rotation).setLength(cameraMotion.destination)
      cameraMotion = null
    }
    requestDraw()
  }

  const stopMotion = () => { cameraMotion = null }
  const viewportObserver = new ResizeObserver(resize)
  viewportObserver.observe(surface)
  resize()
  controls.addEventListener('change', cameraChanged)
  controls.addEventListener('start', stopMotion)
  canvas.addEventListener('pointerdown', pointerDown)
  canvas.addEventListener('pointerup', pointerUp)
  canvas.addEventListener('pointermove', pointerMove)
  canvas.addEventListener('pointerleave', pointerClear)
  canvas.addEventListener('pointercancel', pointerClear)
  canvas.addEventListener('webglcontextrestored', requestDraw)
  surface.addEventListener('keydown', onKeyDown)
  document.addEventListener('visibilitychange', visibility)
  reducedMotion.addEventListener('change', motionPreference)

  return {
    update, setToggles, focus, reset, zoom,
    dispose() {
      running = false
      cancelAnimationFrame(frameRequest)
      viewportObserver.disconnect()
      reducedMotion.removeEventListener('change', motionPreference)
      document.removeEventListener('visibilitychange', visibility)
      surface.removeEventListener('keydown', onKeyDown)
      canvas.removeEventListener('pointerdown', pointerDown)
      canvas.removeEventListener('pointerup', pointerUp)
      canvas.removeEventListener('pointermove', pointerMove)
      canvas.removeEventListener('pointerleave', pointerClear)
      canvas.removeEventListener('pointercancel', pointerClear)
      canvas.removeEventListener('webglcontextrestored', requestDraw)
      controls.removeEventListener('start', stopMotion)
      controls.removeEventListener('change', cameraChanged)
      controls.dispose()
      labels.clear()
      earth.dispose()
      models.dispose()
      euSpace.dispose()
      programmes.dispose()
      disposeLinks(edges)
      removeOrbits()
      orbitMaterial.dispose()
      outlineMaterial.dispose()
      packet.geometry.dispose()
      packet.material.dispose()
      packetHalo.geometry.dispose()
      packetHalo.material.dispose()
      ringGeometry.dispose()
      ringMaterial.dispose()
      renderer.dispose()
      canvas.remove()
    },
  }
}
