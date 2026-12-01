// Renders real VentaIQ mobile screens (the app's own widgets) with the launch-video demo
// data, as PNGs at phone resolution.
//
//   node export-fixtures.mjs
//   TZ=Asia/Kolkata flutter test test/capture_test.dart      # writes out/*.png at 3x
//
// Only the API and the signed-in user are replaced; every widget, theme and string is the app's.
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:ventaiq_mobile/core/models/models.dart';
import 'package:ventaiq_mobile/core/providers/app_providers.dart';
import 'package:ventaiq_mobile/core/services/api_service.dart';
import 'package:ventaiq_mobile/core/theme/app_theme.dart';
import 'package:ventaiq_mobile/features/inbox/chat_screen.dart';
import 'package:ventaiq_mobile/features/auth/login_screen.dart';
import 'package:ventaiq_mobile/features/inbox/inbox_screen.dart';
import 'package:ventaiq_mobile/features/leads/lead_detail_screen.dart';
import 'package:ventaiq_mobile/features/settings/settings_screen.dart';
import 'package:ventaiq_mobile/features/tasks/tasks_screen.dart';
import 'package:ventaiq_mobile/l10n/gen/app_localizations.dart';

const _phoneLogical = Size(412, 892);
const _dpr = 3.0;
const _statusBarInset = 32.0;

late Map<String, dynamic> demo;
final requests = <String>[];

/// Moves every ISO timestamp by whole days so the story's "last night / this morning" stays
/// true relative to the machine's clock (times of day are kept).
Object? _rebase(Object? v, Duration shift) {
  if (v is Map) return <String, dynamic>{for (final e in v.entries) e.key.toString(): _rebase(e.value, shift)};
  if (v is List) return v.map((e) => _rebase(e, shift)).toList();
  if (v is String && RegExp(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}').hasMatch(v)) {
    final d = DateTime.tryParse(v);
    if (d != null) return d.add(shift).toUtc().toIso8601String();
  }
  return v;
}

Future<void> _loadFont(String family, List<String> files) async {
  final loader = FontLoader(family);
  for (final f in files) {
    final bytes = File(f).readAsBytesSync();
    loader.addFont(Future.value(ByteData.view(Uint8List.fromList(bytes).buffer)));
  }
  await loader.load();
}

ApiService _demoApi() {
  final api = ApiService();
  api.dio.options.baseUrl = 'https://demo.invalid/api';
  api.dio.interceptors.insert(
    0,
    InterceptorsWrapper(onRequest: (options, handler) {
      final path = options.path.replaceFirst(RegExp(r'^https?://[^/]+/api'), '');
      requests.add('${options.method} $path');
      Object? body;
      final convs = demo['conversations'] as List;
      if (path == '/inbox/conversations' && options.method == 'GET') {
        body = {'items': convs, 'total': convs.length};
      } else if (path.startsWith('/inbox/conversations/') && path.endsWith('/messages')) {
        final id = path.split('/')[3];
        body = {'items': (demo['messages'] as Map)[id] ?? [], 'hasMore': false};
      } else if (path == '/team') {
        body = demo['team'];
      } else if (path == '/lead-stages') {
        body = demo['stages'];
      } else if (path == '/auth/me') {
        body = demo['me'];
      } else if (path.endsWith('/whatsapp-instances')) {
        // Empty on purpose: the composer's "Sending as" dropdown sets a style with no font
        // family, which the test engine can only draw as placeholder boxes.
        body = <dynamic>[];
      } else if (path == '/marketing-materials') {
        body = demo['materials'];
      } else if (path.startsWith('/leads/') && (demo['leads'] as Map).containsKey(path.split('/')[2]) && path.split('/').length == 3) {
        body = (demo['leads'] as Map)[path.split('/')[2]];
      } else if (path.startsWith('/ai/leads/')) {
        body = (demo['aiState'] as Map)[path.split('/')[3]] ?? {};
      } else if (path == '/agent-reports/calls') {
        // The lead's call log reads a paged object, not a bare list.
        body = {'items': <dynamic>[], 'total': 0};
      } else if (path.endsWith('/facets') || path.endsWith('/counts') || path.endsWith('/summary')) {
        body = <String, dynamic>{};
      } else {
        body = options.method == 'GET' ? <dynamic>[] : <String, dynamic>{};
      }
      handler.resolve(Response(requestOptions: options, statusCode: 200, data: body));
    }),
  );
  return api;
}

/// The app's theme (Ivory Crest, the only mode). AppBar text styles name the token fonts,
/// which the test engine must have loaded; see setUpAll.
ThemeData _theme() => AppTheme.lightTheme;

Future<void> _settle(WidgetTester tester, {int rounds = 12}) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 120)));
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Future<void> _capture(WidgetTester tester, String name, Widget screen) async {
  tester.view.physicalSize = _phoneLogical * _dpr;
  tester.view.devicePixelRatio = _dpr;
  tester.view.padding = FakeViewPadding(top: _statusBarInset * _dpr, bottom: 16 * _dpr);
  addTearDown(tester.view.reset);

  final me = demo['me'] as Map<String, dynamic>;
  final user = User(
    id: 'u-priyanka',
    name: 'Priyanka',
    email: 'priyanka@demo.ventaiq.in',
    role: 'admin',
    token: 'demo',
    organizationId: me['organizationId'] as String?,
  );

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        apiServiceProvider.overrideWithValue(_demoApi()),
        userProvider.overrideWith((ref) => user),
      ],
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme(),
        themeMode: ThemeMode.light,
        localizationsDelegates: const [
          ...AppLocalizations.localizationsDelegates,
        ],
        supportedLocales: AppLocalizations.supportedLocales,
        locale: const Locale('en'),
        home: RepaintBoundary(key: const ValueKey('shot'), child: screen),
      ),
    ),
  );
  await _settle(tester);
  final boundary = tester.renderObject<RenderRepaintBoundary>(find.byKey(const ValueKey('shot')));
  await tester.runAsync(() async {
    final image = await boundary.toImage(pixelRatio: _dpr);
    final png = await image.toByteData(format: ui.ImageByteFormat.png);
    File('out/$name.png').writeAsBytesSync(png!.buffer.asUint8List());
  });
  // Let the app's sqflite writes (chat draft store) finish before the tree is torn down.
  await tester.pumpWidget(const SizedBox());
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
    await tester.pump(const Duration(seconds: 11));
  }
}

void main() {
  setUpAll(() async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    SharedPreferences.setMockInitialValues({
      'access_token': 'demo',
      'organization_id': 'org-demo',
      'api_base_url': 'https://demo.invalid/api',
    });

    final raw = jsonDecode(File('test/fixtures.json').readAsStringSync()) as Map<String, dynamic>;
    final storyNow = DateTime.parse(raw['now'] as String).toLocal();
    final today = DateTime.now();
    final shiftDays = DateTime(today.year, today.month, today.day)
        .difference(DateTime(storyNow.year, storyNow.month, storyNow.day))
        .inDays;
    demo = _rebase(raw, Duration(days: shiftDays)) as Map<String, dynamic>;

    const fonts = '../../assets/fonts';
    final roboto = ['$fonts/Roboto-400.ttf', '$fonts/Roboto-500.ttf', '$fonts/Roboto-600.ttf', '$fonts/Roboto-700.ttf'];
    // Inter / Fraunces (the token fonts) are not bundled in the app yet, so a device falls
    // back to Roboto; the capture does the same by registering Roboto under those names.
    for (final family in ['Roboto', AppTokens.fontBody, AppTokens.fontHeading]) {
      await _loadFont(family, roboto);
    }
    final sdk = Platform.environment['FLUTTER_ROOT'] ?? '';
    await _loadFont('MaterialIcons', ['$sdk/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf']);
  });

  tearDownAll(() {
    File('out/requests.log').writeAsStringSync(requests.join('\n'));
  });

  testWidgets('mobile inbox', (tester) async {
    await _capture(tester, 'mobile-inbox', const InboxScreen());
  });

  testWidgets('mobile chat', (tester) async {
    await _capture(
      tester,
      'mobile-chat',
      const ChatScreen(
        conversationId: 'conv-ramesh',
        customerName: 'Ramesh Granite',
        assigneeName: 'Priyanka',
        platform: 'whatsapp',
      ),
    );
  });

  testWidgets('mobile login', (tester) async {
    await _capture(tester, 'mobile-login', const LoginScreen());
  });

  testWidgets('mobile tasks', (tester) async {
    await _capture(tester, 'mobile-tasks', const TasksScreen());
  });

  testWidgets('mobile lead detail', (tester) async {
    await _capture(tester, 'mobile-lead-detail', const LeadDetailScreen(leadId: 'lead-ramesh'));
  });

  testWidgets('mobile settings', (tester) async {
    await _capture(tester, 'mobile-settings', const SettingsScreen());
  });
}
