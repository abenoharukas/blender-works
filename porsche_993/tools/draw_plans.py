"""Draw measured profile plots in the coordinate systems of the reference sheets."""
from pathlib import Path
import json,tempfile,ctypes as ct,ctypes.util
root=Path(__file__).resolve().parents[1]
temp_out=Path('/tmp/blender-works/porsche_993/debug')
temp_out.mkdir(parents=True,exist_ok=True)
cairo=ct.CDLL(ct.util.find_library('cairo') or '/opt/homebrew/lib/libcairo.dylib')
def call(n,*args,ptr=False):
    f=getattr(cairo,'cairo_'+n)
    if ptr:f.restype=ct.c_void_p
    r=f(*[ct.c_double(a) if isinstance(a,float) else a for a in args])
    return ct.c_void_p(r) if ptr else r
# view, origin in pixels, pixels/metre along the drawing axes
sheets={"four_views":(1288,1062,[("side",413.5,626,137,137),("side",413.5,947,-137,137),("front",1014.5,626,-137,137),("rear",1014.5,947,137,137)]),1996:(480,493,[('side',240.5,150.5,80,80),('top',240.5,389,80,80),
                       ('front',143.5,290,-80,80),('rear',336,290,80,80)]),
        1994:(479,394,[('side',151,112,64.3,64.3),('side',151,235,-64.3,64.3),
                       ('top',151,314,64.3,64.3),('front',393,112,-64.3,64.3),('rear',393,235,64.3,64.3)])}
for year,(w,h,views) in sheets.items():
    ref=call('image_surface_create_from_png',bytes(root/'refs'/f'993_{year}.png'),ptr=True)
    for tag in ('before','after'):
        data=temp_out/f'plan_{tag}.json'
        if not data.exists():continue
        lines=json.loads(data.read_text())
        factor=1 if year=="four_views" else 3
        surface=call('image_surface_create',0,factor*w,factor*h,ptr=True)
        c=call('create',surface,ptr=True)
        call('scale',c,float(factor),float(factor))
        call('set_source_surface',c,ref,0.,0.)
        call('paint',c)
        call('set_source_rgba',c,0.,.67,.93,.96)
        call('set_line_width',c,1.65 if factor==1 else .69)
        for view,x0,y0,sx,sy in views:
            for line in lines[view]:
                for i,(x,y,z) in enumerate(line):
                    px=x0+sx*(y if view in ('front','rear') else x)
                    py=y0-sy*(y if view=='top' else z)
                    call('line_to' if i else 'move_to',c,px,py)
            call('stroke',c)
        call('surface_write_to_png',surface,bytes(temp_out/f'{year}_{tag}.png'))
