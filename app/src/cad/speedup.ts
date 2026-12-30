/**
 * Works around a quadratic step in the library's DWG writer: for every block it searches its
 * own entity list once per entity, which takes about a minute for 70,000 entities.
 * The library is not modified on disk; one method is wrapped at run time.
 */
// The package only exports its index, so the class is reached by file path.
import { DwgObjectWriter } from '../../../tooling/node_modules/@node-projects/acad-ts/dist/IO/DWG/DwgStreamWriters/DwgObjectWriter.js';

const proto = (DwgObjectWriter as any).prototype;
const original = proto._getCompatibleEntities;

proto._getCompatibleEntities = function (this: unknown, entities: any): any[] {
  const list: any[] = original.call(this, entities);
  if (list.length < 1000) return list;

  // lookups come in list order: try the next item before searching
  let next = 0;
  const find = list.find;
  list.find = function (predicate: any): any {
    if (next < list.length && predicate(list[next], next, list)) return list[next++];
    return find.call(list, predicate);
  };

  const owner = entities.owner;
  if (owner && (owner.layout != null || !(owner.ownedObjectHandles?.length > 0))) {
    // the writer copies the handle list, then checks every handle against that copy:
    // let the copy happen and leave nothing for the redundant check
    const map = list.map;
    list.map = function (fn: any): any {
      const handles = map.call(list, fn) as any[];
      let copied = false;
      const iterate = handles[Symbol.iterator];
      handles[Symbol.iterator] = function () {
        if (copied) return ([] as any[])[Symbol.iterator]();
        copied = true;
        return iterate.call(handles);
      };
      return handles as any;
    } as any;
  }
  return list;
};
