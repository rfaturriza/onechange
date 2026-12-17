type Frame = {width:number; height:number; data:Uint8ClampedArray}
type Rect = {x:number; y:number; width:number; height:number}

function validRect(r:Rect, width:number, height:number) {
  return [r.x,r.y,r.width,r.height].every(Number.isSafeInteger) &&
    r.x>=0 && r.y>=0 && r.width>0 && r.height>0 && r.x+r.width<=width && r.y+r.height<=height
}

// Rectangle includes its top/left edge, excludes its bottom/right edge.
// Compare premultiplied channels so invisible RGB values do not create noise.
// Exclusions mark dynamic areas (clocks, carousels). Changes there are counted
// as ignored, never as inside or outside, and never reach the mask.
export function compare(before:Frame, after:Frame, allowed?:Rect, tolerance=0, exclusions:readonly Rect[]=[]) {
  const {width,height,data:a} = before
  const b = after.data
  const size = width * height
  if (![width,height,size].every(Number.isSafeInteger) || width<=0 || height<=0 ||
      width!==after.width || height!==after.height || a.length!==size*4 || b.length!==size*4)
    throw new RangeError('Expected two matching RGBA frames')
  if (!Number.isInteger(tolerance) || tolerance<0 || tolerance>255) throw new RangeError('Invalid tolerance')
  if (allowed && !validRect(allowed, width, height)) throw new RangeError('Invalid region')
  if (!Array.isArray(exclusions) || exclusions.some((r) => !r || !validRect(r, width, height)))
    throw new RangeError('Invalid exclusion')

  let skip:Uint8Array|undefined
  if (exclusions.length) {
    skip = new Uint8Array(size)
    for (const r of exclusions)
      for (let y=r.y;y<r.y+r.height;y++) skip.fill(1, y*width+r.x, y*width+r.x+r.width)
  }
  const mask = new Uint8Array(size)
  let inside=0, outside=0, ignored=0
  for(let p=0;p<size;p++){
    const i=p*4
    const alpha=a[i+3], beta=b[i+3]
    let changed = Math.abs(alpha-beta)>tolerance
    for(let c=i;!changed && c<i+3;c++) changed=Math.abs(a[c]*alpha-b[c]*beta)>255*tolerance
    if(!changed) continue
    if(skip && skip[p]) { ignored++; continue }
    const x=p%width, y=Math.floor(p/width)
    if(allowed && x>=allowed.x && x<allowed.x+allowed.width && y>=allowed.y && y<allowed.y+allowed.height) inside++
    else { mask[p]=1; outside++ }
  }
  return {inside,outside,ignored,mask}
}
