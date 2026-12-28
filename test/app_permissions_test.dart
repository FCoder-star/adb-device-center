import 'dart:io';
import '../bin/app_permissions.dart';

void check(bool condition, String description) {
  if (!condition) throw StateError(description);
  stdout.writeln('PASS $description');
}

String fixture({
  bool camera = true,
  String flags = 'USER_SET|USER_FIXED',
  bool microphone = false,
  int sdk = 35,
}) =>
    '''
Packages:
  Package [com.example.app] (123):
    versionCode=1 minSdk=23 targetSdk=$sdk
    requested permissions:
      android.permission.INTERNET
      android.permission.CAMERA
    install permissions:
      android.permission.INTERNET: granted=true
    User 0: installed=true hidden=false
      runtime permissions:
        android.permission.CAMERA: granted=false, flags=[ ]
    User 10: installed=true hidden=false
      runtime permissions:
        android.permission.CAMERA: granted=$camera, flags=[ $flags ]
        android.permission.RECORD_AUDIO: granted=$microphone, flags=[ ]
        android.permission.POST_NOTIFICATIONS: granted=false, flags=[ POLICY_FIXED ]
      enabledComponents:
        com.example.component: granted=true, flags=[ ]
  Package [com.other.app] (456):
    User 10: installed=true
      runtime permissions:
        android.permission.SEND_SMS: granted=true, flags=[ ]
''';

Future<void> main() async {
  var camera = true, microphone = false, flags = 'USER_SET|USER_FIXED';
  var user = 10, failRevoke = false, fakeSuccess = false, failReadback = false;
  var reads = 0;
  final calls = <List<String>>[];
  final lock = <String>{};
  final manager = AppPermissions(
    () async => 'fake-adb',
    busy: lock,
    run: (_, args) async {
      calls.add(args);
      if (args.contains('get-current-user'))
        return ProcessResult(0, 0, '$user\n', '');
      if (args.contains('dumpsys')) {
        reads++;
        if (failReadback && reads > 1)
          return ProcessResult(0, 1, '', 'offline');
        return ProcessResult(
          0,
          0,
          fixture(camera: camera, flags: flags, microphone: microphone),
          '',
        );
      }
      if (args.contains('revoke') && failRevoke)
        return ProcessResult(0, 1, '', 'SecurityException');
      if (!fakeSuccess) {
        if (args.contains('grant') || args.contains('revoke')) {
          if (args.last == 'android.permission.CAMERA')
            camera = args.contains('grant');
          if (args.last == 'android.permission.RECORD_AUDIO')
            microphone = args.contains('grant');
        }
        if (args.contains('clear-permission-flags')) flags = '';
      }
      return ProcessResult(0, 0, '', '');
    },
  );
  Future<void> rejected(Map<String, dynamic> body, String name) async {
    final start = calls.length;
    var denied = false;
    try {
      await manager.change('phone', 'com.example.app', body);
    } catch (_) {
      denied = true;
    }
    check(
      denied && !calls.skip(start).any((args) => args.contains('pm')),
      name,
    );
  }

  final data = await manager.read('phone', 'com.example.app');
  final entries = data['permissions'] as List<Map<String, Object?>>;
  check(
    entries.length == 3 && entries.first['granted'] == true,
    'only runtime permissions for exact package and current user are read',
  );
  check(
    entries.last['editable'] == false,
    'policy-fixed permissions remain read-only',
  );
  check(
    (parseAppPermissions(fixture(sdk: 22), 'com.example.app', 10)['permissions']
            as List)
        .every((p) => p['editable'] == false),
    'legacy applications stay read-only',
  );
  var missing = false;
  try {
    parseAppPermissions(fixture(), 'com.missing.app', 10);
  } catch (_) {
    missing = true;
  }
  check(
    missing,
    'missing application does not expose another package permissions',
  );
  const body = {
    'action': 'reset',
    'confirmed': true,
    'userId': 10,
    'permission': 'android.permission.CAMERA',
  };
  await rejected({
    ...body,
    'confirmed': false,
  }, 'unconfirmed mutation cannot execute');
  await rejected({
    ...body,
    'action': 'shell',
  }, 'unknown actions cannot execute');
  await rejected({
    ...body,
    'permission': 'android.permission.INTERNET',
  }, 'install permissions cannot be changed');
  await rejected({
    ...body,
    'permission': 'android.permission.CAMERA;id',
  }, 'unlisted or injected permission cannot execute');
  await rejected({
    ...body,
    'permission': 'android.permission.POST_NOTIFICATIONS',
  }, 'policy-fixed mutation is rejected');
  user = 0;
  await rejected(body, 'changed Android user requires a fresh confirmation');
  user = 10;
  lock.add('phone/com.example.app');
  await rejected(
    body,
    'data reset and permission changes share a mutation lock',
  );
  lock.clear();
  final result = await manager.change('phone', 'com.example.app', body);
  check(
    result['success'] == true && !camera && flags.isEmpty,
    'reset revokes and clears user choice flags with readback',
  );
  final commands = calls.where((args) => args.contains('pm')).toList();
  check(
    commands.length == 2 &&
        commands.first[4] == 'revoke' &&
        commands.last[4] == 'clear-permission-flags',
    'reset orders revoke before clearing flags',
  );
  check(
    commands.every((args) => args[5] == '--user' && args[6] == '10'),
    'mutations explicitly bind the Android user',
  );
  check(
    !calls.any(
      (args) => args.contains('clear') || args.contains('reset-permissions'),
    ),
    'permission reset never clears data or globally resets permissions',
  );
  check(
    (await manager.change('phone', 'com.example.app', {
              ...body,
              'action': 'grant',
            }))['success'] ==
            true &&
        camera,
    'grant verifies the resulting state',
  );
  failRevoke = true;
  final start = calls.length;
  final failure = await manager.change('phone', 'com.example.app', body);
  check(
    failure['success'] == false &&
        !calls
            .skip(start)
            .any((args) => args.contains('clear-permission-flags')),
    'failed revoke prevents flag changes and reports failure',
  );
  failRevoke = false;
  fakeSuccess = true;
  check(
    (await manager.change('phone', 'com.example.app', body))['success'] ==
        false,
    'successful exit code with unchanged permission is not reported as success',
  );
  fakeSuccess = false;
  reads = 0;
  failReadback = true;
  final unknown = await manager.change('phone', 'com.example.app', body);
  check(
    unknown['success'] == false && unknown['warning'] != null,
    'lost connection after mutation retains command results without claiming success',
  );
  failReadback = false;
  camera = true;
  microphone = true;
  final all = await manager.change('phone', 'com.example.app', {
    ...body,
    'action': 'resetAll',
  });
  check(
    all['success'] == true &&
        (all['results'] as List).length == 2 &&
        !camera &&
        !microphone,
    'batch reset affects editable permissions only',
  );
}
