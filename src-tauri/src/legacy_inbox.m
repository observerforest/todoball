#import <Foundation/Foundation.h>
#include <sys/stat.h>
#include <stdbool.h>

// Inspect metadata without fetching the body of a File Provider placeholder.
static bool localFile(const char *path, struct stat *info) {
    return path && lstat(path, info) == 0 && S_ISREG(info->st_mode) && !(info->st_flags & SF_DATALESS);
}

void tb_coordinate_inbox(const char *path, void *context, void (*access)(void *)) {
    @autoreleasepool {
        struct stat initial;
        if (!localFile(path, &initial)) return;
        NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
        NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
        // Updating the contents (including via an atomic rename) uses writing options 0.
        [coordinator coordinateWritingItemAtURL:url options:0 error:nil byAccessor:^(NSURL *current) {
            // Foundation may spell the same location /var or /private/var. A
            // move to a different file must not redirect the acknowledgement.
            struct stat requested, coordinated;
            if (localFile(path, &requested) && localFile(current.fileSystemRepresentation, &coordinated)
                && requested.st_dev == coordinated.st_dev && requested.st_ino == coordinated.st_ino) {
                access(context);
            }
        }];
    }
}
