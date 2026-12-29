import { ESLintUtils } from '@typescript-eslint/utils';

// The production Redis user is restricted by ACL. Before adding a command here,
// make sure that user is allowed to run it.
const ALLOWED_COMMANDS = ['get', 'set', 'del'];

const CLIENT_MEMBERS = [
  'connect',
  'quit',
  'disconnect',
  'on',
  'isReady',
  'isOpen',
];

const ALLOWED_MEMBERS = new Set([...ALLOWED_COMMANDS, ...CLIENT_MEMBERS]);

const getMemberName = ({ computed, property }) => {
  if (!computed) return property.name;
  return property.type === 'Literal' ? String(property.value) : null;
};

export default ESLintUtils.RuleCreator.withoutDocs({
  meta: {
    type: 'problem',
    messages: {
      notAllowed:
        'Redis \'{{name}}\' may be blocked by the production ACL. Allowed commands: {{allowed}}.',
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    const services = ESLintUtils.getParserServices(context);
    const checker = services.program.getTypeChecker();

    return {
      MemberExpression(node) {
        const type = checker.getNonNullableType(
          services.getTypeAtLocation(node.object),
        );
        if (type.aliasSymbol?.name !== 'RedisClientType') return;

        const name = getMemberName(node);
        if (name && ALLOWED_MEMBERS.has(name)) return;

        context.report({
          node: node.property,
          messageId: 'notAllowed',
          data: {
            name: name ?? 'dynamic command',
            allowed: ALLOWED_COMMANDS.join(', '),
          },
        });
      },
    };
  },
});
