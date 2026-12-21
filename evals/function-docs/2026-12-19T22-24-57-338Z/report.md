# Function documentation audit — 2026-12-19T22-24-57-338Z

Functions in the registry: 196. Pages audited: 10. Functions with at least one problem: 19.

## Page problems (count of pages)

- EMPTY_PAGE: 0
- NO_DESCRIPTION: 0
- NO_SYNTAX: 5
- NO_EXAMPLES: 0
- ONE_EXAMPLE: 0
- NO_NOTES: 5
- SHORT_TEXT: 0
- EMPTY_EQUATION: 0
- EXAMPLE_ERROR: 3

## Function problems

- **sin**: NO_SYNTAX(Sin Cos Tan); NO_NOTES(Sin Cos Tan)
- **cos**: NO_SYNTAX(Sin Cos Tan); NO_NOTES(Sin Cos Tan)
- **tan**: NO_SYNTAX(Sin Cos Tan); NO_NOTES(Sin Cos Tan)
- **asin**: NO_SYNTAX(ASin ACos ATan); NO_NOTES(ASin ACos ATan); EXAMPLE_ERROR(page has blocks the audit does not run)(ASin ACos ATan)
- **acos**: NO_SYNTAX(ASin ACos ATan); NO_NOTES(ASin ACos ATan); EXAMPLE_ERROR(page has blocks the audit does not run)(ASin ACos ATan)
- **atan**: NO_SYNTAX(ASin ACos ATan); NO_NOTES(ASin ACos ATan); EXAMPLE_ERROR(page has blocks the audit does not run)(ASin ACos ATan)
- **sinh**: NO_SYNTAX(Sinh Cosh Tanh); NO_NOTES(Sinh Cosh Tanh)
- **cosh**: NO_SYNTAX(Sinh Cosh Tanh); NO_NOTES(Sinh Cosh Tanh)
- **tanh**: NO_SYNTAX(Sinh Cosh Tanh); NO_NOTES(Sinh Cosh Tanh)
- **asec**: NO_SYNTAX(asec acsc acot); NO_NOTES(asec acsc acot); EXAMPLE_ERROR(page has blocks the audit does not run)(asec acsc acot)
- **acsc**: NO_SYNTAX(asec acsc acot); NO_NOTES(asec acsc acot); EXAMPLE_ERROR(page has blocks the audit does not run)(asec acsc acot)
- **acot**: NO_SYNTAX(asec acsc acot); NO_NOTES(asec acsc acot); EXAMPLE_ERROR(page has blocks the audit does not run)(asec acsc acot)
- **asech**: NO_SYNTAX(sech acsch acoth); NO_NOTES(sech acsch acoth); EXAMPLE_ERROR(page has blocks the audit does not run)(sech acsch acoth)
- **acsch**: NO_SYNTAX(sech acsch acoth); NO_NOTES(sech acsch acoth); EXAMPLE_ERROR(page has blocks the audit does not run)(sech acsch acoth)
- **acoth**: NO_SYNTAX(sech acsch acoth); NO_NOTES(sech acsch acoth); EXAMPLE_ERROR(page has blocks the audit does not run)(sech acsch acoth)
- **isnan**: NO_ROW_ON_FUNCTIONS_PAGE
- **isinf**: NO_ROW_ON_FUNCTIONS_PAGE
- **squash**: NO_ROW_ON_FUNCTIONS_PAGE
- **rand**: SLUG_HAS_WHITESPACE("tWqiQegq-9 ")

## Documents in the folder that the functions page does not link to

- Data and Arrays / Append (5DUGfuEf3X)
- Data and Arrays / firstPos (ld4yZqDVoh)
- Data and Arrays / IntVec (BC9ZumWMJ6)
- Data and Arrays / numinds (Fys341Ovf8)
- Data and Arrays / rand randMat (yEcQLfDj54)
- Basic Math / round (Cb12Ox1fCv)

## Pages

### Trigonometric / asec acsc acot (h3UynxNWQl)

Functions linked: acot, asec, acsc. Blocks: 136. Text: 4799 characters. Flags: NO_SYNTAX, NO_NOTES, EXAMPLE_ERROR(page has blocks the audit does not run).
Not run by the audit: PLOT.

- `x1=[-2*pi:0.1:2*pi]`  →  [-6.28319, -6.18319, -6.08319, -5.98319, -5.88319, -5.78319, -5.68319, -5.58319, -5.48319, -5.38319, -5.28319, -5.18319, -5.08319, -4.98319, -4.88319, -4.78319, -4.68319, -4.58319, -4.48319, -4.38319, -4.28319, -4.18319, -4.08319, -3.98319] … (1x126)
- `x1=[-2*pi:0.1:2*pi]`  →  [-6.28319, -6.18319, -6.08319, -5.98319, -5.88319, -5.78319, -5.68319, -5.58319, -5.48319, -5.38319, -5.28319, -5.18319, -5.08319, -4.98319, -4.88319, -4.78319, -4.68319, -4.58319, -4.48319, -4.38319, -4.28319, -4.18319, -4.08319, -3.98319] … (1x126)
- `x=x1/pi`  →  [-2, -1.96817, -1.93634, -1.90451, -1.87268, -1.84085, -1.80901, -1.77718, -1.74535, -1.71352, -1.68169, -1.64986, -1.61803, -1.5862, -1.55437, -1.52254, -1.4907, -1.45887, -1.42704, -1.39521, -1.36338, -1.33155, -1.29972, -1.26789] … (1x126)
- `x=x1/pi`  →  [-2, -1.96817, -1.93634, -1.90451, -1.87268, -1.84085, -1.80901, -1.77718, -1.74535, -1.71352, -1.68169, -1.64986, -1.61803, -1.5862, -1.55437, -1.52254, -1.4907, -1.45887, -1.42704, -1.39521, -1.36338, -1.33155, -1.29972, -1.26789] … (1x126)
- `angle1=0`  →  0
- `angle1=0`  →  0
- `angle2=pi/2`  →  1.5707963
- `angle2=pi/2`  →  1.5707963
- `angle3=pi/3`  →  1.0471976
- `angle3=pi/3`  →  1.0471976
- `angle4=pi`  →  3.1415927
- `angle4=pi`  →  3.1415927
- `angle5=0deg`  →  0 rad
- `angle5=0deg`  →  0 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle8=125deg`  →  2.1816616 rad
- `angle8=125deg`  →  2.1816616 rad
- `asec0=asec(0)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asec0=asec(0)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asec1=asec(pi/2)`  →  0.88068924
- `asec1=asec(pi/2)`  →  0.88068924
- `asec2=asec(pi/3)`  →  0.30137361
- `asec2=asec(pi/3)`  →  0.30137361
- `asec3=asec(pi)`  →  1.2468502
- `asec3=asec(pi)`  →  1.2468502
- `asec4=asec( angle1)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asec4=asec( angle1)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asec5=asec( angle2)`  →  0.88068924
- `asec5=asec( angle2)`  →  0.88068924
- `asec6=asec(angle3 )`  →  0.30137361
- `asec6=asec(angle3 )`  →  0.30137361
- `asec7=asec( angle4 )`  →  1.2468502
- `asec7=asec( angle4 )`  →  1.2468502
- `asec8=asec( angle7)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asec8=asec( angle7)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asec9=asec(25 deg)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asec9=asec(25 deg)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acsc0=acsc(0)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acsc0=acsc(0)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acsc1=acsc(pi/2)`  →  0.69010709
- `acsc1=acsc(pi/2)`  →  0.69010709
- `acsc2=acsc(pi/3)`  →  1.2694227
- `acsc2=acsc(pi/3)`  →  1.2694227
- `acsc3=acsc(pi)`  →  0.32394611
- `acsc3=acsc(pi)`  →  0.32394611
- `acsc4=acsc(angle1)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acsc4=acsc(angle1)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acsc5=acsc(angle2)`  →  0.69010709
- `acsc5=acsc(angle2)`  →  0.69010709
- `acsc6=acsc(angle3)`  →  1.2694227
- `acsc6=acsc(angle3)`  →  1.2694227
- `acsc7=acsc(angle4)`  →  0.32394611
- `acsc7=acsc(angle4)`  →  0.32394611
- `acsc8=acsc(angle7)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acsc8=acsc(angle7)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acsc9=acsc(25 deg)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acsc9=acsc(25 deg)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acot0=acot(0)`  →  1.5707963
- `acot0=acot(0)`  →  1.5707963
- `acot1=acot(pi/2)`  →  0.5669115
- `acot1=acot(pi/2)`  →  0.5669115
- `acot2=acot(pi/3)`  →  0.76234753
- `acot2=acot(pi/3)`  →  0.76234753
- `acot3=acot(pi)`  →  0.30816907
- `acot3=acot(pi)`  →  0.30816907
- `acot4=acot(angle1)`  →  1.5707963
- `acot4=acot(angle1)`  →  1.5707963
- `acot5=acot(angle2)`  →  0.5669115
- `acot5=acot(angle2)`  →  0.5669115
- `acot6=acot(angle3)`  →  0.76234753
- `acot6=acot(angle3)`  →  0.76234753
- `acot7=acot(angle4)`  →  0.30816907
- `acot7=acot(angle4)`  →  0.30816907
- `acot8=acot(angle7)`  →  1.1593664
- `acot8=acot(angle7)`  →  1.1593664
- `acot9=acot(25 deg)`  →  1.1593664
- `acot9=acot(25 deg)`  →  1.1593664
- `sinv=asec(x1)`  →  [1.73063, 1.73324, 1.73593, 1.73872, 1.7416, 1.74458, 1.74767, 1.75088, 1.7542, 1.75765, 1.76122, 1.76495, 1.76881, 1.77284, 1.77704, 1.78142, 1.78598, 1.79075, 1.79574, 1.80097, 1.80644, 1.81219, 1.81822, 1.82457] … (1x126)
- `sinv=asec(x1)`  →  [1.73063, 1.73324, 1.73593, 1.73872, 1.7416, 1.74458, 1.74767, 1.75088, 1.7542, 1.75765, 1.76122, 1.76495, 1.76881, 1.77284, 1.77704, 1.78142, 1.78598, 1.79075, 1.79574, 1.80097, 1.80644, 1.81219, 1.81822, 1.82457] … (1x126)
- `cosv=acsc( x1)`  →  [-0.159835, -0.162442, -0.165137, -0.167923, -0.170805, -0.173789, -0.176879, -0.180081, -0.183402, -0.186849, -0.190429, -0.194149, -0.198019, -0.202047, -0.206243, -0.210619, -0.215187, -0.219958, -0.224948, -0.230172, -0.235646, -0.24139, -0.247424, -0.25377] … (1x126)
- `cosv=acsc( x1)`  →  [-0.159835, -0.162442, -0.165137, -0.167923, -0.170805, -0.173789, -0.176879, -0.180081, -0.183402, -0.186849, -0.190429, -0.194149, -0.198019, -0.202047, -0.206243, -0.210619, -0.215187, -0.219958, -0.224948, -0.230172, -0.235646, -0.24139, -0.247424, -0.25377] … (1x126)
- `tanv=acot( x1)`  →  [-0.157831, -0.160341, -0.16293, -0.165604, -0.168367, -0.171222, -0.174175, -0.17723, -0.180393, -0.18367, -0.187067, -0.19059, -0.194247, -0.198044, -0.201992, -0.206097, -0.210371, -0.214822, -0.219463, -0.224305, -0.229363, -0.234649, -0.240179, -0.245972] … (1x126)
- `tanv=acot( x1)`  →  [-0.157831, -0.160341, -0.16293, -0.165604, -0.168367, -0.171222, -0.174175, -0.17723, -0.180393, -0.18367, -0.187067, -0.19059, -0.194247, -0.198044, -0.201992, -0.206097, -0.210371, -0.214822, -0.219463, -0.224305, -0.229363, -0.234649, -0.240179, -0.245972] … (1x126)

### Trigonometric / ASin ACos ATan (wei6UWRrsj)

Functions linked: asin, acos, atan. Blocks: 134. Text: 4707 characters. Flags: NO_SYNTAX, NO_NOTES, EXAMPLE_ERROR(page has blocks the audit does not run).
Not run by the audit: PLOT.

- `x1=[-2*pi:0.1:2*pi]`  →  [-6.28319, -6.18319, -6.08319, -5.98319, -5.88319, -5.78319, -5.68319, -5.58319, -5.48319, -5.38319, -5.28319, -5.18319, -5.08319, -4.98319, -4.88319, -4.78319, -4.68319, -4.58319, -4.48319, -4.38319, -4.28319, -4.18319, -4.08319, -3.98319] … (1x126)
- `x1=[-2*pi:0.1:2*pi]`  →  [-6.28319, -6.18319, -6.08319, -5.98319, -5.88319, -5.78319, -5.68319, -5.58319, -5.48319, -5.38319, -5.28319, -5.18319, -5.08319, -4.98319, -4.88319, -4.78319, -4.68319, -4.58319, -4.48319, -4.38319, -4.28319, -4.18319, -4.08319, -3.98319] … (1x126)
- `x=x1/pi`  →  [-2, -1.96817, -1.93634, -1.90451, -1.87268, -1.84085, -1.80901, -1.77718, -1.74535, -1.71352, -1.68169, -1.64986, -1.61803, -1.5862, -1.55437, -1.52254, -1.4907, -1.45887, -1.42704, -1.39521, -1.36338, -1.33155, -1.29972, -1.26789] … (1x126)
- `x=x1/pi`  →  [-2, -1.96817, -1.93634, -1.90451, -1.87268, -1.84085, -1.80901, -1.77718, -1.74535, -1.71352, -1.68169, -1.64986, -1.61803, -1.5862, -1.55437, -1.52254, -1.4907, -1.45887, -1.42704, -1.39521, -1.36338, -1.33155, -1.29972, -1.26789] … (1x126)
- `angle1=0`  →  0
- `angle1=0`  →  0
- `angle2=pi/2`  →  1.5707963
- `angle2=1/2`  →  0.5
- `angle3=pi/3`  →  1.0471976
- `angle3=1/3`  →  0.33333333
- `angle4=pi`  →  3.1415927
- `angle4=1`  →  1
- `angle5=0deg`  →  0 rad
- `angle5=0deg`  →  0 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle8=125deg`  →  2.1816616 rad
- `angle8=125deg`  →  2.1816616 rad
- `asin0=asin(0)`  →  0
- `asin0=asin(0)`  →  0
- `asin1=asin(pi/2)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asin1= asin(1/2)`  →  0.52359878
- `asin2=asin(pi/3)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asin2=asin(1/3)`  →  0.33983691
- `asin3=asin(pi)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asin3= asin(0.75)`  →  0.84806208
- `asin4=asin( angle1)`  →  0
- `asin4=asin( angle1)`  →  0
- `asin5=asin( angle2)`  →  0.52359878
- `asin5=asin( angle2)`  →  0.52359878
- `asin6=asin(angle3 )`  →  0.33983691
- `asin6=asin(angle3 )`  →  0.33983691
- `asin7=asin( angle4 )`  →  1.5707963
- `asin7=asin( angle4 )`  →  1.5707963
- `asin8=asin( angle7)`  →  0.45151845
- `asin8=asin( angle7)`  →  0.45151845
- `asin9=asin(25 deg)`  →  0.45151845
- `asin9=asin(25 deg)`  →  0.45151845
- `acos0=acos(0)`  →  1.5707963
- `acos0=acos(0)`  →  1.5707963
- `acos1=acos(pi/2)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acos1= acos(1/2)`  →  1.0471976
- `acos2=acos(pi/3)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acos2= acos(1/3)`  →  1.2309594
- `acos3=acos(pi)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acos3=acos(2/3)`  →  0.84106867
- `acos4=acos(angle1)`  →  1.5707963
- `acos4= acos(angle1)`  →  1.5707963
- `acos5=acos(angle2)`  →  1.0471976
- `acos5= acos(angle2)`  →  1.0471976
- `acos6=acos(angle3)`  →  1.2309594
- `acos6=acos(angle3)`  →  1.2309594
- `acos7=acos(angle4)`  →  0
- `acos7=acos(angle4)`  →  0
- `acos8=acos(angle7)`  →  1.1192779
- `acos8=acos(angle7)`  →  1.1192779
- `acos9=acos(25 deg)`  →  1.1192779
- `acos9=acos(25 deg)`  →  1.1192779
- `atan0=atan(0)`  →  0
- `atan0=atan(0)`  →  0
- `atan1=atan(pi/2)`  →  1.0038848
- `atan1=atan(pi/2)`  →  1.0038848
- `atan2=atan(pi/3)`  →  **ERROR: Format1: 'atan2' is a reserved function name.**
- `atan2a=atan(pi/3)`  →  0.80844879
- `atan3=atan(pi)`  →  1.2626273
- `atan3= atan(pi)`  →  1.2626273
- `atan4=atan(angle1)`  →  0
- `atan4=atan(angle1)`  →  0
- `atan5=atan(angle2)`  →  0.46364761
- `atan5=atan(angle2)`  →  0.46364761
- `atan6=atan(angle3)`  →  0.32175055
- `atan6=atan(angle3)`  →  0.32175055
- `atan7=atan(angle4)`  →  0.78539816
- `atan7=atan(angle4)`  →  0.78539816
- `atan8=atan(angle7)`  →  0.41142993
- `atan8=atan(angle7)`  →  0.41142993
- `atan9=atan(25 deg)`  →  0.41142993
- `atan9=atan(25 deg)`  →  0.41142993
- `asinv=asin(x1)`  →  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] … (1x126)
- `asinv=asin(x1)`  →  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] … (1x126)
- `acosv=acos( x1)`  →  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] … (1x126)
- `acosv= acos( x1)`  →  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] … (1x126)
- `atanv=atan( x1)`  →  [-1.41297, -1.41046, -1.40787, -1.40519, -1.40243, -1.39957, -1.39662, -1.39357, -1.3904, -1.38713, -1.38373, -1.38021, -1.37655, -1.37275, -1.3688, -1.3647, -1.36043, -1.35597, -1.35133, -1.34649, -1.34143, -1.33615, -1.33062, -1.32482] … (1x126)
- `atanv= atan( x1)`  →  [-1.41297, -1.41046, -1.40787, -1.40519, -1.40243, -1.39957, -1.39662, -1.39357, -1.3904, -1.38713, -1.38373, -1.38021, -1.37655, -1.37275, -1.3688, -1.3647, -1.36043, -1.35597, -1.35133, -1.34649, -1.34143, -1.33615, -1.33062, -1.32482] … (1x126)

### Trigonometric / asinh / acosh / atanh (epNKmZXbi6)

Functions linked: asinh, acosh, atanh. Blocks: 16. Text: 753 characters. Flags: none.

- `a = asinh(sinh(2))`  →  2
- `b = acosh(1)`  →  0
- `c = atanh(tanh(0.5))`  →  0.5
- `v = linspace(0, 0.9, 5)`  →  [0, 0.225, 0.45, 0.675, 0.9] (1x5)
- `w = atanh(v)`  →  [0, 0.228917, 0.4847, 0.819872, 1.47222] (1x5)

### Trigonometric / atan2 (b8cybQnE6b)

Functions linked: atan2. Blocks: 15. Text: 953 characters. Flags: none.

- `a = atan2(1, 1)`  →  0.78539816
- `b = atan2(1, 0)`  →  1.5707963
- `c = atan2(1, -1)`  →  2.3561945
- `cDeg = rad2deg(c)`  →  135

### Trigonometric / cot / sec / csc (Tbe0NcTRAZ)

Functions linked: cot, sec, csc. Blocks: 16. Text: 844 characters. Flags: none.

- `a = cot(pi/4)`  →  1
- `b = sec(0)`  →  1
- `c = csc(pi/2)`  →  1
- `angles = linspace(pi/6, pi/2, 4)`  →  [0.523599, 0.872665, 1.22173, 1.5708] (1x4)
- `cotVals = cot(angles)`  →  [1.73205, 0.8391, 0.36397, 6.12323e-17] (1x4)

### Trigonometric / deg2rad / rad2deg (cDQIjAHqYN)

Functions linked: deg2rad, rad2deg. Blocks: 16. Text: 821 characters. Flags: none.

- `a = deg2rad(180)`  →  3.1415927
- `b = rad2deg(pi)`  →  180
- `s = sin(deg2rad(30))`  →  0.5
- `rads = linspace(0, 2*pi, 5)`  →  [0, 1.5708, 3.14159, 4.71239, 6.28319] (1x5)
- `degs = rad2deg(rads)`  →  [0, 90, 180, 270, 360] (1x5)

### Trigonometric / sech acsch acoth (CXePhOIjOm)

Functions linked: acoth, asech, acsch. Blocks: 134. Text: 5215 characters. Flags: NO_SYNTAX, NO_NOTES, EXAMPLE_ERROR(page has blocks the audit does not run).
Not run by the audit: PLOT.

- `x1=[-2*pi:0.1:2*pi]`  →  [-6.28319, -6.18319, -6.08319, -5.98319, -5.88319, -5.78319, -5.68319, -5.58319, -5.48319, -5.38319, -5.28319, -5.18319, -5.08319, -4.98319, -4.88319, -4.78319, -4.68319, -4.58319, -4.48319, -4.38319, -4.28319, -4.18319, -4.08319, -3.98319] … (1x126)
- `x1=[-2*pi:0.1:2*pi]`  →  [-6.28319, -6.18319, -6.08319, -5.98319, -5.88319, -5.78319, -5.68319, -5.58319, -5.48319, -5.38319, -5.28319, -5.18319, -5.08319, -4.98319, -4.88319, -4.78319, -4.68319, -4.58319, -4.48319, -4.38319, -4.28319, -4.18319, -4.08319, -3.98319] … (1x126)
- `x=x1/pi`  →  [-2, -1.96817, -1.93634, -1.90451, -1.87268, -1.84085, -1.80901, -1.77718, -1.74535, -1.71352, -1.68169, -1.64986, -1.61803, -1.5862, -1.55437, -1.52254, -1.4907, -1.45887, -1.42704, -1.39521, -1.36338, -1.33155, -1.29972, -1.26789] … (1x126)
- `x=x1/pi`  →  [-2, -1.96817, -1.93634, -1.90451, -1.87268, -1.84085, -1.80901, -1.77718, -1.74535, -1.71352, -1.68169, -1.64986, -1.61803, -1.5862, -1.55437, -1.52254, -1.4907, -1.45887, -1.42704, -1.39521, -1.36338, -1.33155, -1.29972, -1.26789] … (1x126)
- `angle1=0`  →  0
- `angle1=0`  →  0
- `angle2=pi/2`  →  1.5707963
- `angle2=pi/2`  →  1.5707963
- `angle3=pi/3`  →  1.0471976
- `angle3=pi/3`  →  1.0471976
- `angle4=pi`  →  3.1415927
- `angle4=pi`  →  3.1415927
- `angle5=0deg`  →  0 rad
- `angle5=0deg`  →  0 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle8=125deg`  →  2.1816616 rad
- `angle8=125deg`  →  2.1816616 rad
- `asech0=asech(0)`  →  Infinity
- `asech0=asech(0)`  →  Infinity
- `asech1=asech(pi/2)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech1=asech(pi/2)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `sin2=asech(pi/3)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `sin2=asech(pi/3)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech3=asech(pi)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech3=asech(pi)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech4=asech( angle1)`  →  Infinity
- `asech4=asech( angle1)`  →  Infinity
- `asech5=asech( angle2)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech5=asech( angle2)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech6=asech(angle3 )`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech6=asech(angle3 )`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech7=asech( angle4 )`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech7=asech( angle4 )`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asech8=asech( angle7)`  →  1.4710922
- `asech8=asech( angle7)`  →  1.4710922
- `asech9=asech(25 deg)`  →  1.4710922
- `asech9=asech(25 deg)`  →  1.4710922
- `acsch0=acsch(0)`  →  Infinity
- `acsch0=acsch(0)`  →  Infinity
- `acsch1=acsch(pi/2)`  →  0.59997148
- `acsch1=acsch(pi/2)`  →  0.59997148
- `acsch2=acsch(pi/3)`  →  0.8491423
- `acsch2=acsch(pi/3)`  →  0.8491423
- `acsch3=acsch(pi)`  →  0.31316588
- `acsch3=acsch(pi)`  →  0.31316588
- `acsch4=acsch(angle1)`  →  Infinity
- `acsch4=acsch(angle1)`  →  Infinity
- `acsch5=acsch(angle2)`  →  0.59997148
- `acsch5=acsch(angle2)`  →  0.59997148
- `acsch6=acsch(angle3)`  →  0.8491423
- `acsch6=acsch(angle3)`  →  0.8491423
- `acsch7=acsch(angle4)`  →  0.31316588
- `acsch7=acsch(angle4)`  →  0.31316588
- `acsch8=acsch(angle7)`  →  1.5670165
- `acsch8=acsch(angle7)`  →  1.5670165
- `acsch9=acsch(25 deg)`  →  1.5670165
- `acsch9=acsch(25 deg)`  →  1.5670165
- `acoth0=acoth(0)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acoth0=acoth(0)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acoth1=acoth(pi/2)`  →  0.75246927
- `acoth1=acoth(pi/2)`  →  0.75246927
- `acoth2=acoth(pi/3)`  →  1.8849425
- `acoth2=acoth(pi/3)`  →  1.8849425
- `acoth3=acoth(pi)`  →  0.32976531
- `acoth3=acoth(pi)`  →  0.32976531
- `acoth4=acoth(angle1)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acoth4=acoth(angle1)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acoth5=acoth(angle2)`  →  0.75246927
- `acoth5=acoth(angle2)`  →  0.75246927
- `acoth6=acoth(angle3)`  →  1.8849425
- `acoth6=acoth(angle3)`  →  1.8849425
- `acoth7=acoth(angle4)`  →  0.32976531
- `acoth7=acoth(angle4)`  →  0.32976531
- `acoth8=acoth(angle7)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acoth8=acoth(angle7)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acoth9=acoth(25 deg)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `acoth9=acoth(25 deg)`  →  **ERROR: Solve3: Cannot parse token 'NaN' as a number.**
- `asinv=asech(x1)`  →  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] … (1x126)
- `asinv=asech(x1)`  →  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] … (1x126)
- `acosv=acsch( x1)`  →  [-0.158491, -0.161032, -0.163656, -0.166367, -0.169168, -0.172065, -0.175062, -0.178165, -0.18138, -0.184711, -0.188167, -0.191754, -0.19548, -0.199352, -0.203379, -0.207572, -0.21194, -0.216494, -0.221246, -0.22621, -0.2314, -0.236832, -0.242522, -0.24849] … (1x126)
- `acosv=acsch( x1)`  →  [-0.158491, -0.161032, -0.163656, -0.166367, -0.169168, -0.172065, -0.175062, -0.178165, -0.18138, -0.184711, -0.188167, -0.191754, -0.19548, -0.199352, -0.203379, -0.207572, -0.21194, -0.216494, -0.221246, -0.22621, -0.2314, -0.236832, -0.242522, -0.24849] … (1x126)
- `acotv=acoth( x1)`  →  [-0.16052, -0.163162, -0.165893, -0.168718, -0.171642, -0.17467, -0.177808, -0.181062, -0.184439, -0.187946, -0.19159, -0.19538, -0.199326, -0.203436, -0.207721, -0.212194, -0.216867, -0.221754, -0.226869, -0.232231, -0.237858, -0.243769, -0.249987, -0.256539] … (1x126)
- `acotv=acoth( x1)`  →  [-0.16052, -0.163162, -0.165893, -0.168718, -0.171642, -0.17467, -0.177808, -0.181062, -0.184439, -0.187946, -0.19159, -0.19538, -0.199326, -0.203436, -0.207721, -0.212194, -0.216867, -0.221754, -0.226869, -0.232231, -0.237858, -0.243769, -0.249987, -0.256539] … (1x126)

### Trigonometric / sinc (h6mEhwOckG)

Functions linked: sinc. Blocks: 16. Text: 775 characters. Flags: none.

- `a = sinc(0)`  →  1
- `b = sinc(1)`  →  3.8981718e-17
- `c = sinc(0.5)`  →  0.63661977
- `x = linspace(-3, 3, 200)`  →  [-3, -2.96985, -2.9397, -2.90955, -2.8794, -2.84925, -2.8191, -2.78894, -2.75879, -2.72864, -2.69849, -2.66834, -2.63819, -2.60804, -2.57789, -2.54774, -2.51759, -2.48744, -2.45729, -2.42714, -2.39698, -2.36683, -2.33668, -2.30653] … (1x200)
- `y = sinc(x)`  →  [3.89817e-17, 0.0101371, 0.0203903, 0.0306714, 0.0408899, 0.0509541, 0.060772, 0.0702514, 0.0793012, 0.0878322, 0.0957577, 0.102994, 0.109462, 0.115086, 0.119799, 0.123536, 0.126242, 0.127867, 0.128373, 0.127725, 0.125902, 0.122889, 0.118683, 0.113288] … (1x200)

### Trigonometric / Sin Cos Tan (WjbGRvnJZJ)

Functions linked: sin, cos, tan. Blocks: 136. Text: 5999 characters. Flags: NO_SYNTAX, NO_NOTES.
Not run by the audit: PLOT.

- `x1=[-2*pi:0.1:2*pi]`  →  [-6.28319, -6.18319, -6.08319, -5.98319, -5.88319, -5.78319, -5.68319, -5.58319, -5.48319, -5.38319, -5.28319, -5.18319, -5.08319, -4.98319, -4.88319, -4.78319, -4.68319, -4.58319, -4.48319, -4.38319, -4.28319, -4.18319, -4.08319, -3.98319] … (1x126)
- `x1=[-2*pi:0.1:2*pi]`  →  [-6.28319, -6.18319, -6.08319, -5.98319, -5.88319, -5.78319, -5.68319, -5.58319, -5.48319, -5.38319, -5.28319, -5.18319, -5.08319, -4.98319, -4.88319, -4.78319, -4.68319, -4.58319, -4.48319, -4.38319, -4.28319, -4.18319, -4.08319, -3.98319] … (1x126)
- `x=x1/pi`  →  [-2, -1.96817, -1.93634, -1.90451, -1.87268, -1.84085, -1.80901, -1.77718, -1.74535, -1.71352, -1.68169, -1.64986, -1.61803, -1.5862, -1.55437, -1.52254, -1.4907, -1.45887, -1.42704, -1.39521, -1.36338, -1.33155, -1.29972, -1.26789] … (1x126)
- `x=x1/pi`  →  [-2, -1.96817, -1.93634, -1.90451, -1.87268, -1.84085, -1.80901, -1.77718, -1.74535, -1.71352, -1.68169, -1.64986, -1.61803, -1.5862, -1.55437, -1.52254, -1.4907, -1.45887, -1.42704, -1.39521, -1.36338, -1.33155, -1.29972, -1.26789] … (1x126)
- `angle1=0`  →  0
- `angle1=0`  →  0
- `angle2=pi/2`  →  1.5707963
- `angle2=pi/2`  →  1.5707963
- `angle3=pi/3`  →  1.0471976
- `angle3=pi/3`  →  1.0471976
- `angle4=pi`  →  3.1415927
- `angle4=pi`  →  3.1415927
- `angle5=0deg`  →  0 rad
- `angle5=0deg`  →  0 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle8=125deg`  →  2.1816616 rad
- `angle8=125deg`  →  2.1816616 rad
- `sin0= sin(0)`  →  0
- `sin0=sin(0)`  →  0
- `sin1= sin(pi/2)`  →  1
- `sin1=sin(pi/2)`  →  1
- `sin2= sin(pi/3)`  →  0.8660254
- `sin2=sin(pi/3)`  →  0.8660254
- `sin3=sin(pi)`  →  1.2246468e-16
- `sin3=sin(pi)`  →  1.2246468e-16
- `sin4=sin( 0.5+0.5i)`  →  0.47942554
- `sin4=sin( angle1)`  →  0
- `sin5=sin( angle2)`  →  1
- `sin5=sin( angle2)`  →  1
- `sin6=sin(angle3 )`  →  0.8660254
- `sin6=sin(angle3 )`  →  0.8660254
- `sin7=sin( angle4 )`  →  1.2246468e-16
- `sin7=sin( angle4 )`  →  1.2246468e-16
- `sin8=sin( angle7)`  →  0.42261826
- `sin8=sin( angle7)`  →  0.42261826
- `sin9=sin(25 deg)`  →  0.42261826
- `sin9=sin(25 deg)`  →  0.42261826
- `cos0= cos(0)`  →  1
- `cos0=cos(0)`  →  1
- `cos1= cos(pi/2)`  →  6.123234e-17
- `cos1=cos(pi/2)`  →  6.123234e-17
- `cos2= cos(pi/3)`  →  0.5
- `cos2=cos(pi/3)`  →  0.5
- `cos3=cos(pi)`  →  -1
- `cos3=cos(pi)`  →  -1
- `cos4=cos(angle1)`  →  1
- `cos4=cos(angle1)`  →  1
- `cos5=cos(angle2)`  →  6.123234e-17
- `cos5=cos(angle2)`  →  6.123234e-17
- `cos6=cos(angle3)`  →  0.5
- `cos6=cos(angle3)`  →  0.5
- `cos7=cos(angle4)`  →  -1
- `cos7=cos(angle4)`  →  -1
- `cos8=cos(angle7)`  →  0.90630779
- `cos8=cos(angle7)`  →  0.90630779
- `cos9=cos(25 deg)`  →  0.90630779
- `cos9=cos(25 deg)`  →  0.90630779
- `tan0= tan(0)`  →  0
- `tan0=tan(0)`  →  0
- `tan1= tan(pi/2)`  →  16331239000000000
- `tan1=tan(pi/2)`  →  16331239000000000
- `tan2= tan(pi/3)`  →  1.7320508
- `tan2=tan(pi/3)`  →  1.7320508
- `tan3=tan(pi)`  →  -1.2246468e-16
- `tan3=tan(pi)`  →  -1.2246468e-16
- `tan4=tan(angle1)`  →  0
- `tan4=tan(angle1)`  →  0
- `tan5=tan(angle2)`  →  16331239000000000
- `tan5=tan(angle2)`  →  16331239000000000
- `tan6=tan(angle3)`  →  1.7320508
- `tan6=tan(angle3)`  →  1.7320508
- `tan7=tan(angle4)`  →  -1.2246468e-16
- `tan7=tan(angle4)`  →  -1.2246468e-16
- `tan8=tan(angle7)`  →  0.46630766
- `tan8=tan(angle7)`  →  0.46630766
- `tan9=tan(25 deg)`  →  0.46630766
- `tan9=tan(25 deg)`  →  0.46630766
- `sinv= sin(x1)`  →  [2.44929e-16, 0.0998334, 0.198669, 0.29552, 0.389418, 0.479426, 0.564642, 0.644218, 0.717356, 0.783327, 0.841471, 0.891207, 0.932039, 0.963558, 0.98545, 0.997495, 0.999574, 0.991665, 0.973848, 0.9463, 0.909297, 0.863209, 0.808496, 0.745705] … (1x126)
- `sinv=sin(x1)`  →  [2.44929e-16, 0.0998334, 0.198669, 0.29552, 0.389418, 0.479426, 0.564642, 0.644218, 0.717356, 0.783327, 0.841471, 0.891207, 0.932039, 0.963558, 0.98545, 0.997495, 0.999574, 0.991665, 0.973848, 0.9463, 0.909297, 0.863209, 0.808496, 0.745705] … (1x126)
- `cosv= cos( x1)`  →  [1, 0.995004, 0.980067, 0.955336, 0.921061, 0.877583, 0.825336, 0.764842, 0.696707, 0.62161, 0.540302, 0.453596, 0.362358, 0.267499, 0.169967, 0.0707372, -0.0291995, -0.128844, -0.227202, -0.32329, -0.416147, -0.504846, -0.588501, -0.666276] … (1x126)
- `cosv=cos( x1)`  →  [1, 0.995004, 0.980067, 0.955336, 0.921061, 0.877583, 0.825336, 0.764842, 0.696707, 0.62161, 0.540302, 0.453596, 0.362358, 0.267499, 0.169967, 0.0707372, -0.0291995, -0.128844, -0.227202, -0.32329, -0.416147, -0.504846, -0.588501, -0.666276] … (1x126)
- `tanv= tan( x1)`  →  [2.44929e-16, 0.100335, 0.20271, 0.309336, 0.422793, 0.546302, 0.684137, 0.842288, 1.02964, 1.26016, 1.55741, 1.96476, 2.57215, 3.6021, 5.79788, 14.1014, -34.2325, -7.6966, -4.28626, -2.9271, -2.18504, -1.70985, -1.37382, -1.11921] … (1x126)
- `tanv=tan( x1)`  →  [2.44929e-16, 0.100335, 0.20271, 0.309336, 0.422793, 0.546302, 0.684137, 0.842288, 1.02964, 1.26016, 1.55741, 1.96476, 2.57215, 3.6021, 5.79788, 14.1014, -34.2325, -7.6966, -4.28626, -2.9271, -2.18504, -1.70985, -1.37382, -1.11921] … (1x126)

### Trigonometric / Sinh Cosh Tanh (sZhCoMsf0k)

Functions linked: sinh, cosh, tanh. Blocks: 136. Text: 5579 characters. Flags: NO_SYNTAX, NO_NOTES.
Not run by the audit: PLOT.

- `x1=[-4:0.1:4]`  →  [-4, -3.9, -3.8, -3.7, -3.6, -3.5, -3.4, -3.3, -3.2, -3.1, -3, -2.9, -2.8, -2.7, -2.6, -2.5, -2.4, -2.3, -2.2, -2.1, -2, -1.9, -1.8, -1.7] … (1x81)
- `x1=[-4:0.1:4]`  →  [-4, -3.9, -3.8, -3.7, -3.6, -3.5, -3.4, -3.3, -3.2, -3.1, -3, -2.9, -2.8, -2.7, -2.6, -2.5, -2.4, -2.3, -2.2, -2.1, -2, -1.9, -1.8, -1.7] … (1x81)
- `x=x1/pi`  →  [-1.27324, -1.24141, -1.20958, -1.17775, -1.14592, -1.11408, -1.08225, -1.05042, -1.01859, -0.986761, -0.95493, -0.923099, -0.891268, -0.859437, -0.827606, -0.795775, -0.763944, -0.732113, -0.700282, -0.668451, -0.63662, -0.604789, -0.572958, -0.541127] … (1x81)
- `x=x1/pi`  →  [-1.27324, -1.24141, -1.20958, -1.17775, -1.14592, -1.11408, -1.08225, -1.05042, -1.01859, -0.986761, -0.95493, -0.923099, -0.891268, -0.859437, -0.827606, -0.795775, -0.763944, -0.732113, -0.700282, -0.668451, -0.63662, -0.604789, -0.572958, -0.541127] … (1x81)
- `angle1=0`  →  0
- `angle1=0`  →  0
- `angle2=pi/2`  →  1.5707963
- `angle2=pi/2`  →  1.5707963
- `angle3=pi/3`  →  1.0471976
- `angle3=pi/3`  →  1.0471976
- `angle4=pi`  →  3.1415927
- `angle4=pi`  →  3.1415927
- `angle5=0deg`  →  0 rad
- `angle5=0deg`  →  0 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle6=45 deg`  →  0.78539816 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle7=25 deg`  →  0.43633231 rad
- `angle8=125deg`  →  2.1816616 rad
- `angle8=125deg`  →  2.1816616 rad
- `sinh0=sinh(0)`  →  0
- `sinh0=sinh(0)`  →  0
- `sinh1=sinh(pi/2)`  →  2.3012989
- `sinh1=sinh(pi/2)`  →  2.3012989
- `sinh2=sinh(pi/3)`  →  1.2493671
- `sinh2=sinh(pi/3)`  →  1.2493671
- `sinh3=sinh(pi)`  →  11.548739
- `sinh3=sinh(pi)`  →  11.548739
- `sinh4=sinh( angle1)`  →  0
- `sinh4=sinh( angle1)`  →  0
- `sinh5=sinh( angle2)`  →  2.3012989
- `sinh5=sinh( angle2)`  →  2.3012989
- `sinh6=sinh(angle3 )`  →  1.2493671
- `sinh6=sinh(angle3 )`  →  1.2493671
- `sinh7=sinh( angle4 )`  →  11.548739
- `sinh7=sinh( angle4 )`  →  11.548739
- `sinh8=sinh( angle7)`  →  0.45030996
- `sinh8=sinh( angle7)`  →  0.45030996
- `sinh9=sinh(25 deg)`  →  0.45030996
- `sinh9=sinh(25 deg)`  →  0.45030996
- `cosh0=cosh(0)`  →  1
- `cosh0=cosh(0)`  →  1
- `cosh1=cosh(pi/2)`  →  2.5091785
- `cosh1=cosh(pi/2)`  →  2.5091785
- `cosh2=cosh(pi/3)`  →  1.6002869
- `cosh2=cosh(pi/3)`  →  1.6002869
- `cosh3=cosh(pi)`  →  11.591953
- `cosh3=cosh(pi)`  →  11.591953
- `cosh4=cosh(angle1)`  →  1
- `cosh4=cosh(angle1)`  →  1
- `cosh5=cosh(angle2)`  →  2.5091785
- `cosh5=cosh(angle2)`  →  2.5091785
- `cosh6=cosh(angle3)`  →  1.6002869
- `cosh6=cosh(angle3)`  →  1.6002869
- `cosh7=cosh(angle4)`  →  11.591953
- `cosh7=cosh(angle4)`  →  11.591953
- `cosh8=cosh(angle7)`  →  1.0967128
- `cosh8=cosh(angle7)`  →  1.0967128
- `cosh9=cosh(25 deg)`  →  1.0967128
- `cosh9=cosh(25 deg)`  →  1.0967128
- `tanh0=tanh(0)`  →  0
- `tanh0=tanh(0)`  →  0
- `tanh1=tanh(pi/2)`  →  0.91715234
- `tanh1=tanh(pi/2)`  →  0.91715234
- `tanh2=tanh(pi/3)`  →  0.78071444
- `tanh2=tanh(pi/3)`  →  0.78071444
- `tanh3=tanh(pi)`  →  0.99627208
- `tanh3=tanh(pi)`  →  0.99627208
- `tanh4=tanh(angle1)`  →  0
- `tanh4=tanh(angle1)`  →  0
- `tanh5=tanh(angle2)`  →  0.91715234
- `tanh5=tanh(angle2)`  →  0.91715234
- `tanh6=tanh(angle3)`  →  0.78071444
- `tanh6=tanh(angle3)`  →  0.78071444
- `tanh7=tanh(angle4)`  →  0.99627208
- `tanh7=tanh(angle4)`  →  0.99627208
- `tanh8=tanh(angle7)`  →  0.4105997
- `tanh8=tanh(angle7)`  →  0.4105997
- `tanh9=tanh(25 deg)`  →  0.4105997
- `tanh9=tanh(25 deg)`  →  0.4105997
- `sinhv=sinh(x1)`  →  [-27.2899, -24.6911, -22.3394, -20.2113, -18.2855, -16.5426, -14.9654, -13.5379, -12.2459, -11.0765, -10.0179, -9.05956, -8.19192, -7.40626, -6.69473, -6.0502, -5.46623, -4.93696, -4.45711, -4.02186, -3.62686, -3.26816, -2.94217, -2.64563] … (1x81)
- `sinhv=sinh(x1)`  →  [-27.2899, -24.6911, -22.3394, -20.2113, -18.2855, -16.5426, -14.9654, -13.5379, -12.2459, -11.0765, -10.0179, -9.05956, -8.19192, -7.40626, -6.69473, -6.0502, -5.46623, -4.93696, -4.45711, -4.02186, -3.62686, -3.26816, -2.94217, -2.64563] … (1x81)
- `coshv=cosh( x1)`  →  [27.3082, 24.7113, 22.3618, 20.236, 18.3128, 16.5728, 14.9987, 13.5748, 12.2866, 11.1215, 10.0677, 9.11458, 8.25273, 7.47347, 6.76901, 6.13229, 5.55695, 5.03722, 4.56791, 4.14431, 3.7622, 3.41773, 3.10747, 2.82832] … (1x81)
- `coshv=cosh( x1)`  →  [27.3082, 24.7113, 22.3618, 20.236, 18.3128, 16.5728, 14.9987, 13.5748, 12.2866, 11.1215, 10.0677, 9.11458, 8.25273, 7.47347, 6.76901, 6.13229, 5.55695, 5.03722, 4.56791, 4.14431, 3.7622, 3.41773, 3.10747, 2.82832] … (1x81)
- `tanhv=tanh( x1)`  →  [-0.999329, -0.999181, -0.999, -0.998778, -0.998508, -0.998178, -0.997775, -0.997283, -0.996682, -0.995949, -0.995055, -0.993963, -0.992632, -0.991007, -0.989027, -0.986614, -0.983675, -0.980096, -0.975743, -0.970452, -0.964028, -0.956237, -0.946806, -0.935409] … (1x81)
- `tanhv=tanh( x1)`  →  [-0.999329, -0.999181, -0.999, -0.998778, -0.998508, -0.998178, -0.997775, -0.997283, -0.996682, -0.995949, -0.995055, -0.993963, -0.992632, -0.991007, -0.989027, -0.986614, -0.983675, -0.980096, -0.975743, -0.970452, -0.964028, -0.956237, -0.946806, -0.935409] … (1x81)
