#!/usr/bin/env bash
# BBRx OneClick Debian 12 | v1.2.1 | standalone installer, no kernel replacement
# managed-by: bbrx-oneclick
# Panel adaptation: bundled pinned upstream source; BBRx algorithm changes unchanged.
# Usage: bash BBRx-OneClick-Debian12-v1.2.1.sh [install|--verify]
set -Eeuo pipefail
export LC_ALL=C
info() { printf '[BBRx] %s\n' "$*"; }
err() { printf '[错误] %s\n' "$*" >&2; }
cmd="${1:-install}"
case "$cmd" in install|--verify|verify) ;; *) err '支持 install 或 --verify'; exit 2 ;; esac
for command in tar gzip base64 sha256sum mktemp bash; do
  command -v "$command" >/dev/null || { err "缺少系统基础工具：$command"; exit 1; }
done
work="$(mktemp -d /tmp/bbrx-oneclick.XXXXXXXX)"
trap 'rm -rf -- "$work"' EXIT
# Embedded payload: both SHA256 and shell syntax validated before installation.
base64 -d > "$work/payload.tar.gz" <<'BBRX_PAYLOAD_BASE64'
H4sIAAAAAAAC/+19a3cTR7b2fNavqCjMyCZIsmxsjEE5h4uTYQ23Bc6cmQHGS5batgZbUnTBcDDv
MkkAAzaXhFvCnUBgkmBIwnCxuax1fsp73JL8af7C++zaVd3VrZaBJHPOh9d9zgSru7q6umrXvu+n
0/miFSsN/+ZfebThWNXZKf/F4fu3M9G1ql2fU+dXta9c9RvR9pv/gaNSKqeKeORv/v883n0nXikV
4wPZXNzK7RMDqdJw6F2xfv2O/WJLKpcasopiMF8UG62BbConEu0iLjZnc5X9oiuWEC37ErFErG2F
aG9r74omEq24dVTelYkOHOgRAwPF/VE+UYxmc5jpkRGriEbbitmhbC41IkbzmcqIJTJWMbvPyohU
WQxUsiOZaDk7aonBYn5UPW0fPS5nlePZwr6V8XK60I++Y2l01bKxgn7W79wY/3D75hWqeTqfKxez
A5VyvlhqXSOs/QU8YNTKYQAiPZzKDVklkcmnK3QKjx2wRvJjMXTWN5wtiVK6mC2UcR2Ntm7rE0Wr
MJJKW2KvVcxZI6UVqgcxmC1aY3gjnClaA/l8eYXATOmL+eJYqpjJ5oZioZJVFtFeq5IXhWzBGkxl
R0IYUb5YFps39K/bvDm5IRT6Y++OnZu2bU1G5IxGQhs++DAZiVvldLx0oJQuj8Qy8dWro+aExvCS
g5HQzr51fb1oui9VjI9kB+Jmk0ho/bqdvZs3be1NhpfJhvG8mvkod1uKlUv7wqH1H23avLF/46Yd
Tju5DOHQlnU7/tC7Ixlpvq6R0LYdmz7ctLX/ox2bk5HhcrlQ6onHi6mx2FC2PFwZqJSsIi0HZhoj
Ho1jSfalRjIlDBYrFe/uaBvoSHd1pxODAwlrdWJVV1t7d6at3Rrs7hrsSA+u6kqlwAy64o2LHwmF
ilampVUIcVAUitlceVBEdrd1dOzqSIz+tiT/ahvdnYuI8LLlYfH+79rXiEOhoaJl5XCT/5b2xluo
ORaRWjc07xjdVb//jX32xB7R9FHZ3GDee++u+Vc3q4cfyHuMh2SylnoNvJAI71o492X9AVrJy9b+
bFkkqFnOsjL9RRCaHP6uXbj/YO9Hmzb2RJe1ZDMiWmk9FBZR62PRJvbsEePjAv2KSP3Bk/kXr2rn
7olSJZOXO1xUJy8I6kjUX52p35yafzVTPfes+sX0/Isr/z3xSYQeFkoPW+m9/fkSPSwk6HHRopAU
mS9Fi9aIlSpZ5nOqF29UfzpffzBnn77gb0edoo93RWnYGhmRPeOmUmpgxEru3JBoW53A1Zj/Ln4q
XpJeEa+WTIpIRjKiiPjd7+iC2jX9RoNEe0SNajfuF3JsYfvFF/bx6fmns2LZwe07evv6/ty/dd2W
3p5o9cq3tet3aj/N1eauH/rn88vV+7drxyerV763T39rP3hm8D37+UT13Et75nj96yP/fD4JXlau
lMT802n79MWFL8/Yk4//+fw43jPszlWhmJfb10u72AxgP+VsPtcv2VR+xJxF++iR6o2n1R9vVq8c
r371aOHKj6Jvw3ZRPXnHvnmteuounlM9dcc+/TUGa888s7+8F//j9p3CPv2g/ukLjKZ67kF16rCc
b3cNx3IgnMHsiKXWMjsoh4iJWQY+E6bnYz7fEdgbBRH94OP9uMA7P6yarBHlYSvnTiidFPaTH+37
l+wr9+afnqNHX3pAE/fkjn3kiT152Z6b/efzqerJz2tzV+vfHK1dvoBRgRjtI5Pzs7NoVv16onr9
jpqywSyN9w+9f96ZbMFPzBi4BVSTDPhlZaTc/zHIJa0u0FTGgqfS32K0XOnHMkC8DZm9Fket0f7R
1H7z3Jj3nNMFtfWfo7ah1lColEsVSsP5cn8+l7aMjVLCDGnWq6e3aJUrxZxoQ5PRvZlsUUQx16Oi
bVVbm1BclyZiJJ+GkCqPFvA3/guG3DK6t2yNFnSjeAxb2AL3tGJ/kke4le5LD0OWirYu2RtudPva
ax0QYLkV2k8ky+l3Nkfbh6Z717/vOYTlzeTl4oIyZFN6LEsIEaWmuCcs2t+PZ6x98VxlZKTVpAjh
8DewtbJmbfKW8DLZHVji++6w5GqDkPI5y5gvuqh2AvjgqIgOqpNrAviLGpt96rp992TtxOPqxGHN
uDC9+3R3xioQ2YMfgxc8+bE+89B+cb56ZcKevMp73z79SfX8w38+/8q4AfQ4ZJX75QtIjmtOSMIz
HTRoPQeSJTwAv2U2mtoHeU+Mrj+d9vXiISmjXSOD8D2qXKxY1LmVK1WKumNnvVMjQ/mkHCEoIhmJ
8IbXu/vjMRGN4gWoVVisXbsWf7eYg/QsbZqYvG6c1csN8QtxJXtX0jgi1qxxL+5v9Vzcb1xd3soM
xGFVta8+q81cxMrS5PNzVGOrlEpronyHOqSNTKPBn57Z95Ci7J1pxT5xo/7ihaD2zHqY4/CKg1vZ
Z77hMSime++mffXif08c3mmlMa1iPQQkfvFFJRU+nxJSy2K9taSYlyJo+Z83nmXN8rmRgCSyj83W
Tj0EP2X6YZ7Pk2NPXqzfvCcfB5oCyxnrZwmkVt5RTnJJ5/Bq8ft+WxLuNdqgSniGPbfz5GAtQL0t
jSJ5jbnV5TYPkqcQxa1+mrXSw3lsYnk9YjySpxcP1B22VHIpKP/RYqs5suq1x9VrnwU0G/U0c2Wl
Q1TODc5mfp0Q8fS4MHepPnN74dJ1LMHr+myUWJ6uGpfV7MpLHb532tL3kaieulX9x8k3eCND6Hnn
8NSd6rnHtedf2Ed/tKdm55+egOLymrfRktL3ImcXJg6/XUdjQR05+gI24fyzIwtHpmsvZsyOAtQU
JiTSPaSOEfEQlzrnHe2p6ywh7NvH5ude+LsPktXOM+ZfXYWKYz7j4g3uXelQWs1TDEHdr5iAiPxV
s0AR8TY0eBZ3LDerPXNt4dspZkQYJ72k5GG0YSDyHbXN5EFxY8fErf3lYkqbSPtje/P0Rm/8LKnc
zr84aj/8iubSeLRUxhe7ndrL2yOaEWK0sPdgJcIy2SfKaWHwg/b3f5doGFUUHJMVdd5t0LKhhUPg
Q7HGtYhsin7kxhLEA708RgxbKTwLuroSkcEjKZXeaCS06+qvrtGeOXup/s1hjEbquC9rt2dhGdS+
eyA2bTdHhn5BS0Ej6jIG5H+EyQ2qN55gQ+BBpJnc/kp0Cthm0PMXf24LPbgMhY4EggWpWQYTycLQ
yvgGw0TZC6LctaunVIBLo2fPnvdaiFDG8Z/xdGUgmx4vWrl8a4vRYnxZa8R5lc5W/+TqXZZ8s2N3
DluPZNi7Ygd6jOZzIwcgBlNDuTx4cLoUE1vzIgXHjSgVYO6KMt5nhcjlyaUzmB2qFFPEqbUTR15B
uyLmhAzK9EieNKJYSPWodXKa85Ceeu+AWErWXpytzV2pPzhRvXDfpDvhbWwKrurFxwsXH7GkzNDM
R9777Qfit33it3+JBClsxq0sZOefnnKEH0nbRYUt/G7BEreS25uDgXco7BWdDfJXX/KKXjA3PB39
roG3zcL14dcN/eb3tcvOPZlBuiP+mnvqj66Dkeh7KgXp3Au+xbs57CM/LZybYd1cKIJ3bBqvNfMa
kf4WuvZupUiqI1iuN5qIjQZi0560TG0Ujk3leFBfTjsrnXMMOINiksJnihlimc9JQabMMHfmmafb
h+/Ys0pj1nOvBNDgLxZAzOZNtbt6AbL5Mckh6VEIkDqL3EMml3ObZvm/vnRuJpcbhaNHLDot9cgc
E0E++nUmmNmtV3XEMKo/3bOPTjUdhrc9BuO2l4NxF50ZILuWWPwai/4GcpwuQPy9RjZ3tLnmKw1Y
DaD2fNZ+eBZdgPVmsQ6VstUO5ktMyTtKpgEWnFoqQyOrv7ril4tvIfObC+5uj+D+3xO0vrVV01Uq
+aYrYFWloKk9elCfuSlnDb/wJ0m4Z48Xrl6DulH9/iasioWJ683mjsI25UWmr4UbRFP/2Wwa+tKF
HRbYQq600xoqjeNn7/4yRrM5XyptJ5veONcH2YAXMs7sPJBTd6tzm7MlRBO27bOKgwjblNw5S7S9
ftLkYF87b6Y5Ahun9u3h6ukzUMD0nqCoAAmMwZFsulxybq0/eFS9dAo7za/ZzT+dA7HaL36wv5im
Ob8yCxOKzP2vPqNlgY7HqgcYGdy49QeH0Q2eiFWBp37hi5f1Jw/qj+4tHDutHOlBisybHPpeVsC2
FUjwkccoXUb4jVSsnEV/ZssHhHS29Aipn6UpbpcRY7TPEbnCS2fLOF20Pq5gF1iZWEi27odUGssX
975W6XK4DRu0k1gYvJvYtGHL9gady3FfGSRZIInYnCJpdbSSxZ50eQfmDhY4WykiW6iUsyOlqOzK
PnNq4dh0/cF5Nb3CdNZK0lBe2VQRIlQpHvyDdA8K2eH/RHdM/p8ji+Wbh4me5FOW8R14306BXQfn
+PzckfmXl6Hf1Cc+pRdHU3YnyfbwEEbTMAKi/yHayaEp7w7LlwXJlyEuwCYMgvcIcocUa5dnqjeO
cXzA/uF0/dwLNc+Xa3NfVK9dYZKr3T9un5manz3FeteZa/aZMxQkWtf3uz4EOe7X5u7+CgToJb8d
loyBYl0LVpleWHlGES6lnyUsKPjKaOqAyGOvF7MZS+QrRR2IFBTPEJlKke6k6Gss5N2VHp9oQS1a
gdbLDKtSc+GNsy6XJ51VVBrPMriTZdAJ/76TNFwSWABSHRHNtLS3UnG+j70SYHkL9sduqfDt9mqT
4/IC6XO7m7mkzH6k967g9cBLmg+TuvaPk/bkQ/vI4/m5C2bUKM5S3XGxLCuABED19hn4QU8ZQUIO
bNlHp6FnwchnP2n91ndODMfvwmdegiUaK2ZhrjHLoJWCWeJZrZjYSDH1HOKO0LOyg2iFNyg6Cx6n
RqVYKFUojBwgzdcIWall5HPSuy1jMiogukboaKXzlxPzIprTfnLSuJzO0qlCsruju7urrds5R3r4
3uwABRH4LwqEpMb2ikj8r1us0b48Mgh64uKgVLPFsvZDjuJojcrwQpDXs601rEOZqleEKv+P+Ouu
tujqPe8tU0SkH9jGDK+lRZ8R7yfFqu6ulR3torVVaVs0duTNrFrVnuhSWpInFhVaNJLkpfeYJ6uA
Y0ocUiK5r0Mpa9f2bvsgpMKClCoBPgElc19CvCcGP6allQuLcD9GiCwKuT1hxls5UmpFKufNwuBk
CpX/EQs1sbKS6Dr0OtMuKVe1qeWUFIkQDd0JZigicuIZUo+zWtVGkqsYWZg4Xj35d9Kx4Tw8d53e
VNTu/QSjiFT756cp+nr6W46b00XECQY/FhQeIE/twtzZ6qNrLN4ckSJ0XKM8DNVjaBgCyPPMcNAz
F767pJixfqzU4rye19rsN2JZSwtoIp5oW9nduaqrtVVsya539qpaSt9aNtqjSbEMnYQazVLjgtfo
TYqVbau7RKIjgZytgEZjRqOuzs6OLm7D62HMCcJCjSG/MEcL9Kt/5a6cvEvFh3Tgc+VKN8KICKDT
l2LVMv1gHXEWl0HBBiZ2NBYT25gRsQCSbEikEAIiikaSD/gaNE7K7ilaoxBGUHiUUqKDeYXGODlr
IQuf3rMnj9ZnXoLrkv01ecY+AVV7yolGCQrfM5NFfoJKJpCBfYdyOPyJubg5g1AEu0NAINXzk5IM
H1SP34WjEAkdIyMDqfRedZ9kCpLpvE3kQ+ZQyICekZRAlIjnkwZxhkIY6gkNWrDMrWHf/Ow5bgeX
ZfXCQ/jkDYeqM3ZEu6Cc8UnWUKo/khCqXrzLerPxIARWebd5OQTUF/jooTHXvjtpT/9UvfyqOn3L
SUyAnmlP3yQtW7amBA8dcaAbsdVgFUw+tk9fql5+xI1ZTKoHG4E2EnMyKUo6DJRUChBAv6rzgV/c
kerCcC7gHWtzp9m5QKrk09mFw69sSPfLjzCbLKwdPwXNAHwxlI8hLT68PIn+29O15xfqD846lMbM
z/7mk4UrE5gRrJz2ZExx5oY9eYzmV2oXKjL57DHoktZALiO5Yo5OK12C3g631j57DBWjdndu4cvb
OsjaRM9menXdmESOSP2LLffkyBihB3BhjuEaqTr0tk6SYgyhCuVlvczj5p+OxmNwW+Y0anCeoYzy
UPZ3d/V3raSBNFxKpYrpYVxrMk6o4ZSBNHfEfghqPa97iuv71EOJT69dG0HaYW8ktMvt4PlpVuj3
hOyHR+3rs6SpG5mRnAehZbKozp6Zn/u6duMwQqa09Qx3HJGA9AFhbXkB5Srh8SHeBSR/oBKeuCeG
UtCV22Pd3TBB3hcdsTbMoDTX1/+HikXGq6c+p/1y61rt8gmYQe2d8bbYKtk8EetYRb+62jtxm2L2
sBVTmQNR9p+kx2DMqWe00S3tsU4aRv3Vl/Ozl3kwiimcPmNPH6sdf2bPfAVL2H75GctEIvtn15Vp
c+saSJ3HA2FcPXEBr4A/5p/esqeOzM+Bv5ywj3xvP/upOnF34eLMwq1L9DCmf2IE0iysHp8A5c+/
vFr/xwXq/cVRoufJG0S4F+8y4chOp5kZ8Uwt3HzGJ1mdJo5OfROrMSiAerpyz9W4j8EzeI/5KcV4
XtzAk+EkqB4/ifOKpUvNbAS2OfVHROFyl7LM8jN4hUr+yJXUxiKPiEwyirDcmH96krIh3OxdUAlI
BPuXSZKnovb99/NPj1cvPPPG967XX35hH7kj/ty7k6IVzmPkJsEPlhu4GnFSeBQvAQs6faH6eJLT
c/R+50Qdx0XDaX4g3T/19/5pe++OTVt6t/at29y/bsMfnMQ+o3O5u+C+mp+9PT/7Oe8Pmj0pZUVg
N0ncLqrwHx85XJ95yu9qvqIpNFVy7sbe9ZvWbe3/YMe2rX29Wzcmc/kclH6ryN6SALcEskZGhFf/
91wfTe21Frs+lE4vdrlwoDycz3X4mmDq3lk8JiylVnwLHs7Kk4dqeJWq97+mNL65U5qL1l88gGsd
FML7Qm0TuS+wkShyZXjj7alnZFaC65IfziqW/u/EN/h/5vCpQjlKfpJKgYJknlMqI1xED8Dzkcvr
DHGEv+itrVymxFOaTkXTVrGcHcyCPUKQ6omQ80mTFpa5xFH19KgvhUSuqTGPGatAGqN3GlnHOv5S
7veHqg1cNRATSu1iv9Feefq4IpemiXyUU6Bzqt1MPHKOYSJKZezOUWigzhRYGdJycNUw0qIZs5M4
VFllm+mMP90R7qFbddClX6d4x9LUCk/xNdjPF5xHJ98mmuOk0dVPPaFEPEMIMT8hPd3NCGe1e3uK
bD3aPEMcv+1RdiK86PuxncjfBXPd7KwE/Rw596XhbKFArkfkklN72Z0Kj8pQMUzKKGnQH2bLv68M
wCExlhvJg/XBAiX3ZJYSqmndKccKavzwqLAy2TJr95Uch5GlOs8rNFDJZWhKZFGEPCXnZl8BnkJ6
iTh8E3EORdO0UEJ+lImPRh1Lh1x/keoqzKm10c3mKYONsV964avTC1dvVa++Ir/w00+xl+zLsxB3
nHYmhTrLeJ5kRX5GsE/F+iKZ7rbujsTqlYl0Aqn17Z1d7R3dA22r27pWDQ6uau/qXtmeTqcHulZ3
rlw50NHV3ZnuSK9sX53oWL26o7N7VXciYg5zHPOfQh+lyii5IqNBe2bRcVZv3ASHtW//UH90R2s4
Bc6Mcx4SXqYJOWxkgzrnzLliEcbdwTvJ8T9ovrW/zzoZ5ttT5fQwm3gyML5CkZgiqMFiaohcECWS
RYNEhZUc8ZuhXPY/QSrO5uTmRBia20Q9owovw8YiSzqy/c+RUHZUSoxCqjwMcqF6kBVkGoa4l346
v4J2Imx++QMm8Wiq0KLax7bL67ghBh/vvl2Jno49rSEK4Br3x0ii95exI1usXDpPlSXJSKU8GO2O
tIYgiSLr8+XyiJWj1Pr1oPixbAbPIdLf0dcXkZYsha7IiJV5mUVriOIoxQAr0G3dw7pEKot52nkA
zUd7UY3Q4uTiHrUnv3O1baV66rDsFMUnZfo3iw+MMwTjDWtjteRHMsjdsMZWCMQ8rZFWftDQSH4A
m7Ck/agluCEquTK1biWna6LHiYI3jGkwclB2dahHMSIIKUPZAV+vff8NDUoKK0ooOGh2fyjCzhg5
6zFV8mMME7VNIRp4hJTXbJpcviWaozLpaP3D2aHhfqnLCplQ0v/R1k19YrloJ+U5LhKoaoObLLEm
skI+5O066aC7PZ3IDorlSkHqzxh585FlMFE57tXTaYI7pQEuPqrXdECD84xItn/9uEj7D5yxxUfT
7Daa5XY1DrIxXOtCj8LXeOWK3eX4co5yycjAKBxewgnCi4ExsTyuh2K+dgI3d/PN0nj3eDW5Ozk+
ultE3BMB4+hwx8GzhnBahVylGZRpiQNZayRD44ATlf3kMtwZPKzOxUblLokaVeMa7S7HSOjvLu8u
I7aBLsIrqGHD6f183pWmdFl38m42lx6pIEyzlmu7BsqDseH3IZZwB/1vfd8HSkNc5I7+bKbUcNem
jSX3TnBD8C0ixyJd7N/Z29fdD7VrR9/uFq0DsTdm7yBEPHW4uzW2/N9a/i2paIqoqb8/m8syUWlW
uLtlXz6b2d3aGglRZhk9ALWxlYFci3okj4gqAIlvJBMrsCSpoVISzXZKJpwzuFQj16Q3GYBSsVez
qOqN57BcwKgWbn1WvXKddM8zU+6S0DBhMK2hnLndZVYF13/0Yf+2rS0lSKv8YAukUSVd5nz89xHX
2/mH/g3r+rfv2PTH/p2b/tLbqm5FJ/JlFMenWdZT04/gS8v67R/gpm0f9vf9eXsvpnLHRxv6+rdt
37lC/E5PKLdHY9lnmQIU1OtaBDfot3wGWXZqvPrnayRNi9M/XevPF1Ctqan757/xL3q4iKiaVCKP
CIvhCLaVdL2526rHVFZJ8OkSVtK01yCkZWmNI50vHIBGPlyGJplGJMpS5abYi6SxvQdxZ2gGMRlE
YzkPQmsU9VLngwTWLp6F++fIETEzBdcymeYePaM1tP3Php6YH/gbDJWepOsQytMQKC4gDQTHRtRa
fkQ5BU5+T+5VI/WKs2HhN2GHqyqiUX624679x6UbZKdBq4tueJ2VGhZblLESFo3eUKUvS9Nd6oDk
q2IP0aUH2nLlQWhLNL5u/SbI/lMIlFSfPjWdH1eO209m7OefQHGkJC3pbvIk405e0P4ejztdaqde
c4qT3FwrEp56eLgnz5h+N7/BCDsPf8m3Dy9zTDE27By7eFSHNRqfZ96ktOpBrZR6zEaPzaebmXps
Q1ufAanM5WiqoTbDW5ejn+RfMNddzU4EpJdLn7RewknlwLt8Q3gLb2r3X9pnprm20lkNwQsKP85z
RElAa+TWffaYltAMTehUu3feMtnOHDGPUm4sDNpJntNe7cBHcgQk7PXTsxeWHG3KW/+Vd/GUD0bv
aJqq818igAEnL9oGVnYrp467uhGnHy7pdV2H5PUiB6f03HszAt34//zctH35GjwfnPlkT10gE9Tx
jOt6Uun6gg9GPrSfel80EPJG3nz4xJUH3/TWY8NiBD4Xqk4+McP5+6XVt2mQM8GLJZkcVtaZAlQ9
XSqDke61QAaasIWuoJT2EZXnl1KDlmTjKOovlWOOm/UdT/lJg9+MCyU4p8KZOXfaZMhhkqnEjB6j
zJriNXrypbV/bWFiwgmLeDIgVIBak5g3zi+cEOTY64J7STVbPzsmuN/jf+XXYrnosfCNKKDZRK6j
prxJioSwCxF11VdmTVqs3nhWnXanU83u4VsIV5lTe9wTHCQ/3eWziEmInTt/L+y5x/VX1x33P1Xx
4fFfHjGym4jBSKmls9OpzKJ25mj1058ojsj+d555VS5vRFcPEfQARYJfHwxkv9LPd7YN/sL1MjOJ
fWkwb0k7gR5TLrScPEbcw1gcsv3tw1eq92/Z008xvSaPRBhe435It142FyU/TAmKsQXPXDqVI/fD
AHlmyJVnZSgVS7okYKdBoZIzD+n0q0ZavbIMPQaIMyezUIatjYC2UkLYic6hT6J5EhKcqP7VJ6gW
UXMl50NmfD5BxifIv3b5KQodVE86ExEkV7s3zT+xLYwsEqXcJnx1p25uviFcvOuvMyw8wmcxAW+I
NE/6Pbl8GorAaMXlu0HQIZLghj1fnOfQr4y+q5yZRtGi91fzzRSY2tVYwQfSlG9p5OfpYJSCVfCC
FOBlFIuBjnF9tjb7iusEgwJWxiQ3igQ9vSrbRLgRMBX61s8lwWYkGLO/zLtDdpADijJsR2GkUxYT
0hcY0QabMk6YKp5klRWcFVbEpiU3Bns8HWkntQDJO0oxQ2AQBAxsU38iLU0Y0zmHy3V7lQ3NytqZ
7xijhKL7c3drc/c5hqi49KvvakfuqhfyYBC4U+ivujSTHoZJ6G36YGdyGYzAiBPKVH04iZm8+A46
QUAqpsngZKskwRGEfYxMpU7K3ckvQBoa9cnbA9a4WOuDEnBX2zzr2S/Q+2RnLrlJaYhNpLK+4xrE
AEmWFx9rBIIpSqhgejFoxCPrHF2aOjLkhWBKUlggcxRurn19GOVaUKY49aV6/87Ct7dV6ovcrCbT
Ij3EY+NReJ0be7iQLyumUoJGqratyl/4fe/m7QAfaooiFaIkH1mTItnyLvssxnt7jxBUzwFh6yLV
yFfDv7oJ5H5I6CRVPlRtpORPXOjLVSGICEuQG75FVwTKWzj/HJFMpQL46/6mGm5nuaAOpPNTgoTM
0p5/ivn8llILjvzAudZBT1eKBB+KENy8E8qg9KUXTjn6T8jMGGx693vCkxhYf/jp/PNLvm4YWkvO
OKaAKejKdVAA82SVz8PpZUEcntU2VtP5tVwjgwYmLYwgbY8S3TnxiLU9YsLnJ3G/Zvq8jnK7LHxz
gRKUWEpwrY+zUeTQ6Dape6k3cYQO52mYcoqNiMAXUckWSGq79Z09fUMmYdAbAZ+o4FTZKcp6OmOf
+Duu7SPzAsWnxrX6ZzAAvufoVwir7uCIVI9/gXflBIX66Sv29HmZEvLTvepnp7liTaWqGTklepMd
luAYzxYu/Vg7/J1960s+w6lqaqmkBsIJa5zaRr3TrsOGhHuqorYjs9IeT0WCURNjlmS46VM8XSdu
oPqkNnMTKrHwpfDr2wWiIoIANa6cNHeft0l7q2iaQztZPXWvPn0GNhIUd4gPVYzj3tzhudlJhmXq
5l68N6xsVYStynqvXP+vJ0yF7Cdz1l+Rw8Rdpk4i6oanowbLsGCCjJYpoxvfzV2twsf/eenmn51k
EcCM3XvTKgxf8v5GmvU27G5VPAy+rSY8zDee1a3+qhtiX3gFKgPTBWDeW1BOBaMUZUqRYJp5w4oP
J99+OJ9NWw3ZSdCDOfNZyHx4mV7ETUk4GwmCTgI3XzXwaECGhkxywWa6W12275zERHiqldwrINUg
w9tt0OFvYDBmpxFI0M0TdU+DmBq9J+5lkIvDDJ2TIAfDzHTPt7U68+JB1lHpotBkzk9iTmVe2icR
H56OqtlQc3kw0RMlhnFITSdP4bjUtANmVU/nOP3hn105rYGzqzjnePSP49Go+tHquKX9ODVctKzh
abgHlaS/yAK5azE+mCqVX7dUrjBsXC9HrDVfM71Y40rn9i+fIaICFpGkzHh0GJNBf7UKqULxJVqM
Vvlf/r1cXVVAgO10Vq7kr4P/qcs+/pUQsIvjv67sQFmAH/91VUdiCf/1fxn/dVvO2oCQ1V53ayLD
N4ZCSy8g7Hu6lofCKpR3EwQCC56Tpr7eBAtVQ6HKp4U2bNvR60/H8njC04xgHKJIeFJXNsGuzah/
ubXapjFYzvtICm1Zt3Xdh70b+z/YtLk3EN5UjxhQrNu2fpB8PRSrAiP9l0ORGmiirE6aaKK6a0YU
1Xii7J5twBN9ayhRVpoZObR69VMJ+jTlxxflbHIJfkdLox8AaQ/XCBbTjJUBBm6udu+kPXua0uBu
/0CGt2yzhq0/fUd42b/LKUinGbvj1wbSQ7/IFVus17foSzqpuFr3bbFTKZ9KBSmRCAgPNCyLXw07
laFTmyKnYit7S34cK+74pFO94K+1CKqVaBLoCasAntFOcE48x/LqU5/ayPg/ekTZi/wko47DBVf9
pXUZTs1IkyoMWq9M81h1QP5mIzgJez65QIsj1FzVRY7dH1/WZiY80WV+YrxYyfm4l/Jlm1gW8jzR
aIA/Xpm10qnDgUAygFWXFAkkeAGZJq8scWmi6NRMI1Vde8IDnqGQFHQT5crmYra9jLUY+WUguGo7
zLxCoUYw8q1RJudA35JfUiZpBwzAiAwE4RV7Fk65kOitiDgRAD7/SFbpwZ3AnE75rN8QgZGQF7lT
YeJgNYFg9AAwBkBCMahAE9jFYNRFvhqEuUhwTIvgQjVDhRJuRbRZDB0mg1hiHGKAqw5FAqCglJ+g
AfyQGXAAWmJgU8nim6I0mo293Dygwrj5fJkof6Wfh3gUgFwkGpGEGDbPA4izyB0u1tEaP6DQIpGu
RrjURrgiTfgGvJFnUEFNXXwjdzQug8qWolz+DZ4SRTK+VRZByljTwTGP4kopxzPvxJV9UxbU1snR
0MNzwNs4LqccNNP2CQSGJuqvzjImho+C1NtIVKPA8cONscMqgajwmhyjfQ1ZvY0rhTiND85O+d65
nzWe3oSDLad93OQNYueQcH0yelsb6CEKys09o4DaDLw/glvTYGtvhWTWBCCtac3+W8KbhYUfrjoc
uAJb4+tMyLNFMKKaQkJWfzhWnZjzgEFyUenMrerkk2aokMGAUgZOk1EITdFBU+ZJUEjxJnCPvw7y
VFfr4viZHgQwz3ZVOGJOEbUc9BofZGcjTOeaoKf4UaeaLgiDW8F1Pv/8hoNu5aDRB6BbCeECVr0B
SFUjIJULWxUJXNiAt/kbUkERifUqbYGvxHq3ipK4fKl68Y796qJLBUaH0UoTppQT3VxXV5DWezTK
iaFJitEFoy8aKFiIgcO6BCNkyerBomYYK39VvwNiRfF/BA3nvgZiNYcR4I4kpKHnlNFmxPyxywne
04CLcrjY/ItT1X8cBt4Q+l6Y+AoOdo4QCA8oVHNIKEWXjThKGqvJCXITGJIqZ2Yz2dHXKTIkAZPY
nJWyRnlYNditxpWKBNKwrx7UhFWnK9GVYA07N23GyijkLfnZGyoLxGDhW9jPn8HBTonmhbteCGZH
ft/XB4XUEcO/PUgfXoEqnbHoKxa8IPWJi4gry6vUT796yKESxYIn5vyXy4Rtc0iyVP0Vl7GxsRgg
VSsZpLmDsujzLe7E8RDMmfPU0HqpCN/VgDdapQw/nsSz7dt3sby8yE6kmSYevR2bxReF2rYoWIz6
k7PVuZta5yZUWINq3FJoV7GXGx4wG+gN9hBUJZkTxrG42twkmDQQrQxNvrGSF66p4mBH8No5+WYU
tpLF2g6kGN2Elw2ob9XXLjOEL5lpnKapnhQt+SEREl7osVQmA/Qq+MlCvuiJrMtG9ThpPk9+YJlB
Np/q2IEMhmi3r19HQi2FiC5fq7/4huuyZQotVXTTA7wBF51eQZe0zeu9rK9JNKNU9D/XRf+CGE6s
J+rCGh3USQtXHtpXJ5CMR7kjCDmBj9y/iJIsN8cmwTk2nsr17x5Ig2+SuZDobG9L6AFLp6F3RHQq
uewg/dMTpbaH9DDplAG6dDCxovPQMmVbt7Qk2t6VLd5PJuiE/rk2SZA1na2t5nvwkDjG0jB29arP
J1AByYkBVEl/5qx95jP0itje5yr3A1Hr8wpdWkU+pwDsoHYGpypKXBi5PTSRKlJJO9Mu88j51bAJ
8IDodmGwNnIDnDmrtoO5Q9+0p+gOIxno9HRQZ4dCgylP4pY/H7yJqPHBoOrEbNe4MwE6lWb38Zul
KXrk2aHQgPJyyqBNvixdaVstBKEk8hyFhqDWptJpC4qVDlrRd8hk7pkWpqMIE6CGeCwFwCDpQC1V
5B2DeKsDMTNPM8gJBpr6uSakTk5sSLP3zKub7ejNcw+cTm2kvcWcerMgvTjwOs+J4+NQCwKQfo5H
3MJNM6CrWJyZx8jUZtqa0jNM5b7GRz3kfqGMM06cJsQ7b0YhelN0GTKeSZ9Mka5hH1Ho1EIH4NH4
QhLFFRo+kbT/Y/mJJDeGENYt/V9KciH5zkyB+zr4Gqzd+b6QRP5v2YsDW6Ag2HgQyKyiP/oBnxVZ
NMqy6yMUL+0JbbT4W3ZYzeQOlRvoq2OiuLyz5EIt+Rpn8qj4MJeS6KC4MbRuEKVUSeVOVJ+QcxRO
fVpReJSSd514y4Z8DnX3eAbVOvfKpHwzqlOiAJTMT9+1k+/YE+o7ULCSeCVKdg/17rfSO6nENPAu
uVtDO2S2pBwjFdwlD1ilkFLf5a0oL0m2t4V2bWK5vCf0Hyn6/N/6A8lR2O5ZykIuxhQJ6HnmfEnl
AcikEMjNkS+OIAZc2ZPwtFKId4FKuZcXGre/K2QBLWU/u7F9So8mdbBoReEZlnmgtHVVX2OpkkJu
XWOismZz+/Kot2JITMEzYw6PhkRPChxfs3d6U0+OUQPl9zRLeveVCDT4bBznDqlK7JRlGKqLjxVg
TuN+Z3sP6VHQp2AHcv6Prg8g30kpaMsr/cazw73ahFE+9Nr9rt+a3nHxT6FxFpBhMxjkxSOVRtvY
a+nHk6sbVsn2p67LBGdpOCKnlD8o9PwT++lTJ1OXE4xoNs884AVSgRXOaJXgDJoHNSF9b5EHQPov
3jcNV3NB1SKgQkcpw6OEz0CUrCr0VsjM/hRefnDQKlLpjgonZ0fB3GJi3fa+iMSBkddGs8UifWQz
lUOXI6jthOkCN4gEI6YcC8hlKgKyUDWgHyAXSOQHgR6TJXCB7BBBjegqGgIKSTnsLqY/qaW2W7/q
wwNCqsbHl6TVAM6pcwPlqPtJu1DYDZynomt2qPrP+cEt0C/3mPSn3/MTkn50m4Pc/JDnKzQ+5UK3
WRz8R1WrebzNzq3CAPRxP/WncmNvztG+lHQcDgRy4zCF871LFtYoC1AI7sEwQ3g4P/CQ4BJS9Yra
oIIZvHH73qGens1URN2jeHsy0d32JlhC8nylAAiaDO16fpIpr992Jj3mDb+AM1+ypE5Fyrx3euoK
lN3QOH/vil6XpYOoSTcnms4SP8gSGaoplJ1LKBwmE0mAK7C0lYEVjFipJYHK+OL3cbLnSENti65M
RFOjma6VGpFUkXMyQpcTnd3RhNbgmN6TES9ROr3wZd3YR+pJ+nyn2CV1LXKUZzP4fAlguAGttcdx
Ouh7YhyvjuWLQ3GKzkLOxflUtER1ogApj+O7w52JRHtbH2cO/SVO4m4vVPhRp40gncCHwMqjXb3I
K7everM3Xv0/8sL0nh1tXYn2xvcMer3lrR5QaN5yBMzCWOjOJpOwkef4LLAk66+OgQFQwJ9KP4/a
p3/kvObqpRv2w88MMFkFxwm00pnj9pF79X88qd89zAKIA1QOnp4JuNi0nKChqEl48F0djkr8MVPY
OwT9wyoeIHdedDAZQSoDLxzijWFjCxh8MsgENaN75ONwnqJQvo3fEu1bUYe/VMWHuq3g0I7wxPH3
Zp2eaL7rE1OM9cAT7PAL8wb1KPk5WqkyVJ88YVdVONBBJGVrAZ49KehYZENkKhEWVeJKCyhSGnPk
7ckq8P+hCr5Tzdj+TupMkEW7jy3a5RHFeCLLeabM65iq5WF13X2R8PKAWVN1yvDEuTVl6k6ul9ZT
cso3VaTrSQyfxvkJdqD5RZHcDo7kkSVpV1FwDYBH/QxSPhmmU4MKzFyCycYF6Tyc+bkv7Nkv1Jr4
ngAzuH7zjkeeJd3ZIDgCXGC+YV5QnbWwz6MxT87DX6BIeLHiCCCOU90cfqLh4lqZbuBjgEuNtLyi
UvPM3sIR0funTX2ypYFSYDaBYITZFi/AeshSGZXvquJZbgMesasGJX03KIwt6jXsi+5xYM/HTcPS
FDY6DBvZ5ShfhJqQL8CubFFcpLm64DZYl5YgcT09FPzJWqVke8A15tROBx3G/eGN2WJPT2853dPD
A6O3STYOkkfja0sTVUpG/b3tpMheT4+c7WTACoT9N2xIQcL09OgFSAavi3EblOqeng+tMqYGHUY3
ILckVykkg+Zlg5Rdf5Sy6yMpu6Asl6ygvtaNANfkoxy+3oadXpZgjRmjdatbaKsVOuSxqEWTnyFW
IJEBJbeefWjuQC6t5W/ucsIQQzOQeqqra6i2W25xmEeOxaMlD6dDhgxfFDDkAA03QpAtPWAmfyPO
SqqlUin5A3Qoz8ypL1SM5SsAalL2ByKqe8HvCWdNdaZuiytMMXDfAx4TByAv+8B7MS8oxIWiCsgX
smZK+ZGK+am7mEHr9HDeMPhDfqGgyXxGS2+mDWvtORzEsGijB7CrMH/C9qBnnfy8WiKGVq/eJF6L
RZm7WX/8k7tAqPAyTI/gRTkU8FGNFnh69olxMilNrTdqniGIB9WEdGF1jUB9iqnRwVK0nM+PlBD2
Zk8pTWTABzUi6gV++KR+92tlTU8/VYgC7J5A0fDz8/aD51zFrTGUXew7RhJYlOAMRwNeL/xXOVJn
JXyB+vBrRqy8pAh6YWMKhMPtyc/pAy4MYnrsKP5gyeox79Rn7d2y/UUH3Izc3t4Iewtyk1kceiit
Pk/VLzLdvDSrNNfmBhxNk5wjFzzdb89pwxqzKVUVpXNIjSfIzma+ZqgfPg5GiNbAGdFas/wItJrc
fvxvMU+257sm5GLa6/vAyVt936RV1gBxH7iTkoa276WsIU4JBEyyc+9KhlQ0wvqCggMU1lLG8jjy
Xh7Ytz5l/Vk4kX0nvUmroAf1I3uibYcavp0iQ3i6xdrO9pUANdQfSjFwoxiiavIoqmNVauHfZ/EB
T4o6P/5JdCba8cUMRgHhRFJYNib4sXLmAUWclfzbjxrr9p3xqrltPlzVIGi0iihlDiZ92YNHRhgk
BIj+8Cw58nhEMlFBbNu2hfTVudn6zAxC0lxWKHaOpQpEqEenPTmxRmyelyQR79QU/+oIUodrc59J
TFUvwLN+WXeN3hQj+w1cNyz0jR0Z9nuH2AesAaMMbBH9auFGh8q/wGfkx6GWWRwNYNSUAi305+W8
3xljybSXS8+6OAtFv7NaBABQ3JzwwG2/xVsHOy9NXqekA1M38p5fXnTAu31LrZgQRDSc7nzp8ykW
dS4kQcMADMpqB2Wp755wDbpbyMv4R2oU0qEvzLQeA3cJpTdGOi1lGOqaP4P/e3NzHGMcEhjeDumX
NoE2pNdjmuNtKu+Oy4lvfj3/YtpwzJsv04GXYbOUJD9/U0OC4qn+jeLigFf5JbFf1xHo0KtOVKGg
AH2ohsJAhHWM6MyQRUG9NcK7D1mAwbwHvCUFuembfQTlT6Wao4Uyq5bNYfM9pTgGiMDaZsEsB9e/
MWptZlIobIr7vFIu6IQXIS6IzjTQxmIRbzcWxbm++uM7HhS3y74t5fu2nVhJ6/5qovpojhf6PQ2D
ogMdHOVw11ySqAuL4JsXN/jsv2I8sxPPpLLvc8SG6y/mkAGiKrd9cpLdMzp1npwzcibMgi3ZjQuW
yF9X51wamTypvk5JASuncusXBf78T/RkMnoB8xwxr/IAjagS80IJvYfG6tsT8uUYV4FxCRhXgRbx
2Cx/0sP9GJJsjPHCdsVACxLCS56r5NQ2UpEp2aaf2niDg2bY0LdYTdiQNyrWAIl12fxoMdujROwv
XyEp0hMrc0boU+283/7gMi65aRGt2wr8282b+7FbWecgGNqgz4M0qcGn3COOv05e1R+S0ZYyeXax
aBwwdGA2HEA+98MgQtkYCuCqeRm/pFtdxA+qpXu1Sq7yBmVqGvfUAMLEXx40lseb7KFy+bBEuiJb
SQ/mOvRqHkg5GdZi8iHVSlIWyop4hfDhGFqhVzNqeUxG5GJM8tPciu8mXwEjsoBf87uTKj/zlfxE
lQsWpixKaTYqdB49y4BUorwrDn5TzYjaGhFvSiIDivEXdFR6Gb4f63yVhsJSrBSau8S7I4I8qE5k
+A3qcEVgVgf1QT7FRTpokiimtxSjvGiYWyfrSLEKaKoSeYXIlenTBNuS7IfUl4YqPT+uktL4oQ1J
RUypYPiAEBTi28cItUgCN8c5H5uyHDjW/fSIBDibog8NkblHGdKMjc9KrN7ai0IlOQXXXGjtB0ki
TIBxtVTjCqfBwWMgBjo+AN/R8LjL9cadpd1jwMoyfI0yxeafTiycm2HJQpCILngKTaVi14d94g5n
wOfx0TWFV+AC5hioNxLZ+j7YnWbTk/I1yFX39BteLf56E+YsANWJc5sbgJukFReX/EkmmxPwA17d
GQHLS/mJ2zhnKLsZ5LJEkVJiaJr0DVwxSVM9+YRzaBuyZylu8+oyme6npyiZ00jdxKZEh4acwRBl
bwa71ILg+KTKVqGvEMv9XD1/tjqhXt5ZKgmlJIsOmeZBeg282UFCktLJgaWSnxN2qj2h1mIgAahA
3pzpgxpfwstlg6CD1jQtXGLtiNfbFM6iGSSMwpgBcosJHUShEU79k5nfnD7ouYHghI7cU7lA7EaI
C3A40DOrHp7WAGzx1UO9BiYH4C2mxuWrPvA0BaALp3/zioCmZ17oZF4FL9WUnrwPRcVN7dFdUAIr
o2xMEJ9u0CEmVahKqcreblb54YpY0XNAuCgXXnM4/71AyqGsZYiJJnk8ntaraREWy/oxW9NX2ZnL
OEhdDphr9eodnRAdAIf0K+AP/Swgop8LQeRDHwKpGoqckUnNIktCBzvfAyXNVSJpOTU07hfJPQBE
jYBGoFmlQXvQhpxKCS1MPWBDrtprDMxHbwasrxeTiP2MDZaO04sLAxfQAUjNZwc5WfOmjFG5gwEd
rG5tUM41XiXRpK+foB6IJD1aNmnTTtalkfIusS6lgsgl9YwUp/KSIdvdwidVAI9PFaIk0Pu0xdGa
cCur0AyKx2wTYtg+/eStwZvUG3npjhGNMFGtLC00nJIJ8/SmCE9Sy1AwTx6akyLVpDl51tBENBjp
uAZyMgjQi7k0riGXmhAa54ZICorya5nkpN6hZFz2EIu87qz9OCvtfmoIBGJaBLPpX4zRtHQsHUvH
0rF0LB1Lx9KxdCwdS8fSsXQsHUvH0rF0LB1Lx9KxdCwdS8fSsXQsHUvH0rF0LB1Lx9KxdCwdS8fS
sXQsHUvH0mEe/w9hawHYAMgAAA==
BBRX_PAYLOAD_BASE64
printf '%s  %s\n' '811c34df52c0e4cfd54eaa29ac075f8f52c023134be869f51deb58f9e944b4a4' "$work/payload.tar.gz" | sha256sum -c - >/dev/null || { err '内嵌安装包 SHA-256 校验失败'; exit 1; }
tar -xzf "$work/payload.tar.gz" -C "$work" core.sh manager.sh
for name in core.sh manager.sh; do
  [[ -f "$work/$name" && ! -L "$work/$name" ]] || { err "缺少安装文件：$name"; exit 1; }
  bash -n "$work/$name" || { err "$name 语法检查失败"; exit 1; }
done
printf '%s  %s\n' '337df11236ac925aee3e42b29d65e02d2905c5c672b73a4e1cf4f36e688efc1a' "$work/core.sh" | sha256sum -c - >/dev/null || { err '内核模块脚本校验失败'; exit 1; }
printf '%s  %s\n' 'a3c5aeecea84dc50f2c71435ed174750c3b962b93c214e266db1c74e5fe7fef4' "$work/manager.sh" | sha256sum -c - >/dev/null || { err '中文管理器校验失败'; exit 1; }
if [[ "$cmd" == '--verify' || "$cmd" == 'verify' ]]; then
  info '自包含压缩包完整、SHA-256 和两个脚本的 Bash 语法检查通过。'
  exit 0
fi
[[ "${EUID:-$(id -u)}" -eq 0 ]] || { err '请使用 root 权限在目标 VPS 运行此安装器。'; exit 1; }
[[ -r /etc/os-release ]] || { err '无法识别系统。'; exit 1; }
. /etc/os-release
[[ "${ID:-}" == debian && "${VERSION_ID:-}" == 12 ]] || { err '仅支持 Debian 12。'; exit 1; }
[[ "$(uname -r)" == 6.1.* ]] || { err "目前只支持 Linux 6.1.x；当前：$(uname -r)"; exit 1; }
[[ "$(uname -m)" == x86_64 || "$(uname -m)" == aarch64 ]] || { err '不支持当前 CPU 架构。'; exit 1; }
[[ -d /run/systemd/system ]] || { err '未检测到运行中的 systemd，不支持持久自启动。'; exit 1; }
for destination in /usr/local/sbin/bbrx /usr/local/lib/bbrx-manager/core.sh; do
  if [[ -L "$destination" ]]; then err "$destination 是符号链接，拒绝覆盖"; exit 1; fi
  if [[ -e "$destination" ]]; then
    if [[ "$destination" == */core.sh ]]; then
      grep -Fqx '# managed-by: bbrx-manager-installer' "$destination" || { err "主程序已存在非本工具文件：$destination"; exit 1; }
    else
      grep -Fqx '# managed-by: bbrx-oneclick' "$destination" || { err "管理程序已存在非本工具文件：$destination"; exit 1; }
    fi
  fi
done
if [[ -f /etc/systemd/system/bbrx-restore.service ]] && ! grep -Fqx '# managed-by: bbrx-oneclick' /etc/systemd/system/bbrx-restore.service; then
  err '存在同名第三方 systemd 服务，拒绝覆盖。'; exit 1
fi
if [[ -f /etc/sysctl.d/99-bbrx-manager.conf ]] && ! grep -Fqx '# managed-by: bbrx-manager' /etc/sysctl.d/99-bbrx-manager.conf; then
  err '存在同名第三方 sysctl 配置，拒绝覆盖。'; exit 1
fi
mkdir -p -m 0755 /usr/local/lib/bbrx-manager /usr/local/sbin
for existing in /usr/local/sbin/bbrx /usr/local/lib/bbrx-manager/core.sh; do
  if [[ -f "$existing" ]]; then
    cp -p "$existing" "${existing}.bak.$(date +%Y%m%d%H%M%S)"
  fi
done
install -m 0755 "$work/core.sh" /usr/local/lib/bbrx-manager/core.sh
install -m 0755 "$work/manager.sh" /usr/local/sbin/bbrx
info '中文管理器已安装；开始检测、匹配旧内核 headers 与编译。'
if [[ ! -r "/lib/modules/$(uname -r)/build/Makefile" ]]; then
  helper="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/bbrx-headers.py"
  if [[ -f "$helper" && ! -L "$helper" ]] && command -v python3 >/dev/null; then
    if ! apt-get -o DPkg::Lock::Timeout=180 -o Acquire::Retries=2 install -y --no-remove --no-install-recommends --no-upgrade "linux-headers-$(uname -r)"; then
      python3 "$helper" || { err '无法取得与运行内核完全匹配的编译头文件，已停止；原算法保持不变。'; exit 1; }
    fi
  fi
fi
if ! /usr/local/sbin/bbrx install; then
  err '部署尚未完成；当前内核不会被自动升级或重启。可执行 bbrx status / bbrx diagnose。'
  exit 1
fi
info '安装与自动验收完成。以后输入 bbrx 即可打开中文菜单。'
if [[ -t 0 ]]; then exec /usr/local/sbin/bbrx menu; fi
