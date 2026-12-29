import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'runtime_paths.dart';

// Only the fixed Java source goes to disk. The password and file share a
// length-prefixed stdin stream and never appear in command arguments.
bool _reading = false;
Future<List<List<String>>> inspectCertificates(Stream<List<int>> input) async {
  if (_reading) throw ArgumentError('已有签名文件正在读取');
  _reading = true;
  Directory? dir;
  Process? child;
  Timer? timer;
  Uint8List? payload;
  try {
    final buffer = BytesBuilder();
    await for (final chunk in input.timeout(const Duration(seconds: 15))) {
      if (buffer.length + chunk.length > (8 << 20) + 4100)
        throw ArgumentError('文件过大');
      buffer.add(chunk);
    }
    payload = buffer.takeBytes();
    if (payload.length < 5) throw ArgumentError('请选择非空文件');
    final n = ByteData.sublistView(payload).getUint32(0);
    if (n > 4096 || payload.length <= 4 + n || payload.length - 4 - n > 8 << 20)
      throw ArgumentError('文件或密码长度无效');
    final java = await findJavaExecutable();
    if (java == null) throw ArgumentError('请安装 JDK 17 或设置 JAVA_HOME');
    dir = await Directory.systemTemp.createTemp('device-center-viewer-');
    final source = File('${dir.path}/Viewer.java');
    await source.writeAsString(_viewer);
    final proc = child = await Process.start(java, [
      '-Xmx128m',
      '-Dfile.encoding=UTF-8',
      source.path,
    ], workingDirectory: dir.path);
    timer = Timer(
      const Duration(seconds: 25),
      () => proc.kill(ProcessSignal.sigkill),
    );
    final output = proc.stdout.transform(utf8.decoder).join();
    final errors = proc.stderr.drain<void>();
    proc.stdin.add(payload);
    await proc.stdin.close();
    final code = await proc.exitCode;
    await errors;
    final text = await output;
    if (code == 2) throw ArgumentError('无法读取，请检查文件格式和密钥库密码');
    if (code != 0) throw ArgumentError('读取失败，请检查 JDK 17+ 是否完整或文件是否过大');
    if (text.isEmpty) throw ArgumentError('未找到 X.509 证书');
    return const LineSplitter()
        .convert(text)
        .map(
          (line) => line
              .split('|')
              .map((v) => utf8.decode(base64.decode(v)))
              .toList(),
        )
        .toList();
  } finally {
    timer?.cancel();
    child?.kill();
    payload?.fillRange(0, payload.length, 0);
    _reading = false;
    if (dir != null) await dir.delete(recursive: true);
  }
}

const _viewer = r'''
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.*;

class Viewer {
  static int count;
  static String hash(byte[] bytes,String alg) throws Exception {
    return HexFormat.ofDelimiter(":").withUpperCase().formatHex(MessageDigest.getInstance(alg).digest(bytes));
  }
  static void row(String... fields) {
    StringJoiner line = new StringJoiner("|");
    for(String field:fields) line.add(Base64.getEncoder().encodeToString(field.getBytes(StandardCharsets.UTF_8)));
    System.out.println(line);
  }
  static void cert(String alias,String kind,X509Certificate x) throws Exception {
    if(++count>256) throw new IOException();
    byte[] der=x.getEncoded();
    Date now=new Date();
    row(alias,kind,hash(der,"SHA-1"),hash(der,"MD5"),hash(der,"SHA-256"),hash(der,"SHA-512"),
      x.getSubjectX500Principal().getName(),x.getIssuerX500Principal().getName(),
      x.getSerialNumber().toString(16).toUpperCase(Locale.ROOT),x.getNotBefore().toInstant().toString(),
      x.getNotAfter().toInstant().toString(),x.getSigAlgName(),x.getPublicKey().getAlgorithm(),
      now.before(x.getNotBefore())?"NotYetValid":now.after(x.getNotAfter())?"Expired":"InDate");
  }
  public static void main(String[] args) {
    try {
      DataInputStream input=new DataInputStream(System.in);
      byte[] pw=input.readNBytes(input.readInt());
      byte[] data=input.readAllBytes();
      String type=data.length>=4 && new DataInputStream(new ByteArrayInputStream(data)).readInt()==0xfeedfeed?"JKS":"PKCS12";
      Collection<? extends java.security.cert.Certificate> publicCerts=null;
      if(!type.equals("JKS")){
        try {publicCerts=CertificateFactory.getInstance("X.509").generateCertificates(new ByteArrayInputStream(data));}
        catch(java.security.cert.CertificateException ignored){}
      }
      if(publicCerts!=null && !publicCerts.isEmpty()){
        for(var c:publicCerts)cert("","X.509",(X509Certificate)c);
      } else {
        KeyStore store=KeyStore.getInstance(type);
        char[] password=new String(pw,StandardCharsets.UTF_8).toCharArray();
        try {store.load(new ByteArrayInputStream(data),password);}
        finally {Arrays.fill(password,'\0');Arrays.fill(pw,(byte)0);}
        for(String alias: Collections.list(store.aliases())){
          var chain=store.getCertificateChain(alias);
          if(chain!=null){
            for(int i=0;i<chain.length;i++)cert(alias,type+" "+(i+1)+"/"+chain.length,(X509Certificate)chain[i]);
          } else if(store.getCertificate(alias) instanceof X509Certificate x)cert(alias,type,x);
        }
      }
      if(count>0)row(hash(data,"SHA-1"),hash(data,"MD5"),hash(data,"SHA-256"));
    } catch(Exception e){System.exit(2);}
  }
}
''';
