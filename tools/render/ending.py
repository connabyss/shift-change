def kids(o): return [o] + [k for ch in o.children for k in kids(ch)]
def base(o): return o.name.split('.')[0]
def box(r):
    pts = [o.matrix_world @ mathutils.Vector(v) for o in kids(r) if o.type == 'MESH' for v in o.bound_box]
    return mathutils.Vector([min(p[i] for p in pts) for i in range(3)]), mathutils.Vector([max(p[i] for p in pts) for i in range(3)])
roots = [o for o in sc.objects if base(o) == 'fig' and (o.parent is None or base(o.parent) != 'fig') and any(k.type == 'MESH' for k in kids(o))]
doll = next(r for r in roots if box(r)[0].z > 5); twin = next(r for r in roots if r is not doll)
END = os.environ['END']
def hide(r):
    for k in kids(r): k.hide_render = True
inhouse = lambda p: abs(p.x) < 6.6 and -1.5 < p.z < 11.5 and abs(p.y) < 3
if END == 'free':
    hide(doll); hide(twin)
    for o in sc.objects:
        tp = o.matrix_world.translation
        if o.type == 'LIGHT' and o.data.type != 'SUN' and inhouse(tp) and not (o.data.type == 'SPOT' and -10 < tp.x < -6): o.data.energy = 0; print('off', o.name, flush=True)
    em = set()
    for o in sc.objects:
        if o.type == 'MESH' and inhouse(o.matrix_world.translation):
            for s in o.material_slots:
                if s.material: em.add(s.material)
    for m in em:
        if m.use_nodes:
            for n in m.node_tree.nodes:
                if n.type == 'BSDF_PRINCIPLED' and n.inputs['Emission Strength'].default_value > 0 and (n.inputs['Emission Color'].links or tuple(n.inputs['Emission Color'].default_value)[:3] != (0, 0, 0)):
                    n.inputs['Emission Strength'].default_value *= float(os.environ.get('LEFTGLOW', '0')); print('dark', m.name, flush=True)
else:
    # the burnt twin takes the doll's place: in the top-right room, in front of that room's window, facing out
    hide(doll)
    lo, hi = box(doll); tlo, thi = box(twin)
    sc.render.resolution_x=W; sc.render.resolution_y=H; bpy.context.view_layer.update(); dg=bpy.context.evaluated_depsgraph_get()
    tr,br,bl,tl=c.data.view_frame(scene=sc); u,v=float(os.environ.get('WU','0.621')),1-float(os.environ.get('WV','0.262'))
    pp=c.matrix_world@(bl+(br-bl)*u+(tl-bl)*v); oo=c.matrix_world.translation
    hit,wl,_,_,wob,_=sc.ray_cast(dg,oo,(pp-oo).normalized()); print('window hit',wob.name if wob else None,[round(x,2) for x in wl],flush=True)
    tgt = mathutils.Vector((float(os.environ.get('TX', wl.x)), float(os.environ.get('TY', wl.y - 0.45)), lo.z))
    cur = mathutils.Vector(((tlo.x + thi.x) / 2, (tlo.y + thi.y) / 2, tlo.z))
    twin.matrix_world = mathutils.Matrix.Translation(tgt - cur) @ twin.matrix_world; bpy.context.view_layer.update()
    print('twin parent', twin.parent.name if twin.parent else None, 'box now', [round(x,2) for x in box(twin)[0]], [round(x,2) for x in box(twin)[1]], flush=True)
    if os.environ.get('PROBE'):
        for uu in (0.55,0.6,0.62,0.65,0.69):
            for vv in (0.2,0.26):
                pp=c.matrix_world@(bl+(br-bl)*uu+(tl-bl)*(1-vv)); h2,l2,_,_,o2,_=sc.ray_cast(dg,oo,(pp-oo).normalized()); print('H',uu,vv,o2.name if o2 else None,[round(x,2) for x in l2],flush=True)
        sys.exit(0)
    # face the camera (turn about its own base), then make it solid (the game fades it in and out by opacity)
    bpy.context.view_layer.update(); lo2, hi2 = box(twin); base_c = mathutils.Vector(((lo2.x+hi2.x)/2, (lo2.y+hi2.y)/2, lo2.z))
    fwd0 = mathutils.Vector((0, -1, 0)); tocam = (c.matrix_world.translation - base_c); tocam.z = 0; tocam.normalize()
    yaw = math.atan2(tocam.y, tocam.x) - math.atan2(fwd0.y, fwd0.x) + float(os.environ.get('TROT', '0'))
    R = mathutils.Matrix.Translation(base_c) @ mathutils.Matrix.Rotation(yaw, 4, 'Z') @ mathutils.Matrix.Translation(-base_c)
    twin.matrix_world = R @ twin.matrix_world; bpy.context.view_layer.update()
    for k in kids(twin):
        for s_ in getattr(k, 'material_slots', []):
            m = s_.material
            if not (m and m.use_nodes): continue
            m.blend_method = 'OPAQUE'
            for n in m.node_tree.nodes:
                if n.type == 'BSDF_PRINCIPLED':
                    for l in list(n.inputs['Alpha'].links): m.node_tree.links.remove(l)
                    n.inputs['Alpha'].default_value = 1; n.inputs['Emission Strength'].default_value = float(os.environ.get('EMB', '2.5'))
    heads = [k for k in kids(twin) if k.type == 'MESH' and max(k.dimensions) < 0.3]
    hb = [k.matrix_world @ mathutils.Vector(v) for k in heads for v in k.bound_box]; hc = sum(hb, mathutils.Vector()) / len(hb)
    rad = max(heads[0].dimensions) / 2; fwd = tocam; side = mathutils.Vector((-fwd.y, fwd.x, 0))
    em = bpy.data.materials.new('twin_eye'); em.use_nodes = True; eb = em.node_tree.nodes['Principled BSDF']
    eb.inputs['Base Color'].default_value = (1, 0.85, 0.6, 1); eb.inputs['Emission Color'].default_value = (1, 0.82, 0.55, 1); eb.inputs['Emission Strength'].default_value = float(os.environ.get('EYE', '40'))
    for sd in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=rad * 0.075, location=hc + fwd * rad * 0.95 + side * sd * rad * 0.33 + mathutils.Vector((0, 0, -rad * 0.05)))
        bpy.context.active_object.data.materials.append(em)
    ld = bpy.data.lights.new('twinEmber', 'POINT'); ld.energy = float(os.environ.get('EMBW', '6')); ld.color = (1, 0.36, 0.13); ld.shadow_soft_size = 0.1
    lo_ = bpy.data.objects.new('twinEmber', ld); lo_.location = base_c + fwd * 0.4 + mathutils.Vector((0, 0, 0.5)); sc.collection.objects.link(lo_)
    print('twin at', [round(v, 2) for v in tgt], flush=True)
