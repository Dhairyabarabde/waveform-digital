import { CommonTagMapper } from './GenericTagMapper.js';
// The built-in mappers reuse the same native field definitions for every input.
const normalizedMaps = new WeakMap();
function normalizeMap(tagMap) {
    const cached = normalizedMaps.get(tagMap);
    if (cached) {
        return cached;
    }
    const upperCaseMap = Object.create(null);
    for (const [tag, commonName] of Object.entries(tagMap)) {
        upperCaseMap[tag.toUpperCase()] = commonName;
    }
    normalizedMaps.set(tagMap, Object.freeze(upperCaseMap));
    return upperCaseMap;
}
export class CaseInsensitiveTagMap extends CommonTagMapper {
    constructor(tagTypes, tagMap) {
        super(tagTypes, normalizeMap(tagMap));
    }
    /**
     * @tag  Native header tag
     * @return common tag name (alias)
     */
    getCommonName(tag) {
        return super.getCommonName(tag.toUpperCase());
    }
}
