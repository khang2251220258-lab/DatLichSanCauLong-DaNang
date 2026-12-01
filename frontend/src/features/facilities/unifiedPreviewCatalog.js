import catalog from '../../generated/demoCatalog.json';
import cutover from '../../generated/demoCatalogCutover.json';
import { catalogBeforePublicCutover, demoCutoverForEnvironment } from './demoCatalogCutover';

export default catalogBeforePublicCutover(catalog,demoCutoverForEnvironment(cutover,import.meta.env));
