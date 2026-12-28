"""Convert normalized FBX coordinates in metres to the drawing frame."""
import numpy as np

def remap(P):
    p=P.copy()
    x,y,z=P.T
    p[:,0]=np.interp(x,[-3,-2.191,-1.23,1.125,2.166,3],[-2.949,-2.14,-1.21,1.06,2.14,2.974])
    p[:,1]*=900/896.46
    p[:,2]*=1310/1342.42
    # Lower the cowl and belt, blending out at the roof and sills.
    dz=np.interp(x,[-2.2,-1.75,-1.18,-.72,-.28,.4,1.13,1.66,2.16],
                   [0,6,-10,-42,-24,-18,-10,-25,-6])
    p[:,2]+=.001*dz*np.interp(z,[.35,.79,.94,1.28],[0,.75,1,0])
    return p
